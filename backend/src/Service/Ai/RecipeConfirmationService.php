<?php

declare(strict_types=1);

namespace App\Service\Ai;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\MealPlanEntry;
use App\Entity\Member;
use App\Entity\StockOperation;
use App\Enum\RecipePlanStatus;
use App\Enum\StockOperationType;
use App\Enum\Unit;
use App\Enum\UnitFamily;
use App\Exception\StockConflictException;
use App\Exception\StockException;
use App\Repository\HouseholdProductVariantRepository;
use App\Service\Ai\Safety\DietaryGuardFactory;
use App\Service\Food\SpiceRecognizer;
use App\Service\Stock\ConsumptionLine;
use App\Service\Stock\FefoAllocator;
use App\Service\Stock\FefoPlan;
use App\Service\Stock\ProposalConsolidator;
use App\Service\Stock\SpiceConsumptionPlanner;
use App\Service\Stock\StockOperationGuard;
use App\Service\Stock\StockService;
use Doctrine\ORM\EntityManagerInterface;

/**
 * Applique une proposition de consommation APRÈS confirmation explicite de l'utilisateur.
 *
 * C'est la seule porte par laquelle une recette peut toucher au stock. L'idempotence,
 * l'atomicité et le rejeu sont portés par `StockOperationGuard` (partagé avec les
 * mutations de stock ordinaires) ; cette classe se concentre sur ce qui lui est
 * propre :
 *
 * 1. **Atomicité du plan.** Les lots sont verrouillés, FEFO est recalculé À
 *    L'INTÉRIEUR de la transaction, et un plan devenu incomplet n'écrit rien du
 *    tout — la vérification précède toujours l'application.
 * 2. **Honnêteté.** Les lignes en double sont fusionnées avant planification, si
 *    bien que la quantité annoncée comme appliquée est celle qui a réellement été
 *    retirée — le plafonnement silencieux ne peut plus mentir.
 * 3. **Sûreté alimentaire.** Les exclusions du foyer sont revérifiées ici : une
 *    proposition ancienne, ou forgée, ne peut pas déduire un aliment exclu.
 * 4. **Épices.** Les doses de `spices` du document sont déduites elles aussi, pour
 *    l'ancienne application comme pour la nouvelle ; une épice est plafonnée à ce
 *    qui reste au lieu d'être un manque (`SpiceConsumptionPlanner`).
 */
class RecipeConfirmationService
{
    public function __construct(
        private readonly FefoAllocator $allocator,
        private readonly StockService $stockService,
        private readonly ProposalConsolidator $consolidator,
        private readonly HouseholdProductVariantRepository $variants,
        private readonly StockOperationGuard $operationGuard,
        private readonly DietaryGuardFactory $guards,
        private readonly RecipePlanService $planner,
        private readonly EntityManagerInterface $entityManager,
        private readonly SpiceRecognizer $spiceRecognizer,
        private readonly SpiceConsumptionPlanner $spicePlanner,
    ) {
    }

    /**
     * @param list<array<string, mixed>> $proposal
     * @param array<string, mixed>       $recipe    le document revérifié — celui enregistré,
     *                                              ou celui tout juste normalisé
     *
     * @return array<string, mixed>
     */
    public function confirm(
        Household $household,
        Member $author,
        array $proposal,
        ?string $recipeName,
        string $operationKey,
        array $recipe,
        ?MealPlanEntry $mealPlanEntry = null,
    ): array {
        $lines = $this->consolidator->consolidate($proposal);

        /** @var list<array{line: ConsumptionLine, variant: HouseholdProductVariant}> $targets */
        $targets = $this->resolveTargets($household, $lines);
        $spices = $this->resolveSpices($household, $recipe);
        $requestHash = $this->consolidator->hash($lines, $recipeName, $this->spiceSignatures($spices['entries']));
        $this->assertAllowed($household, $recipe);

        return $this->operationGuard->run(
            $household,
            $operationKey,
            StockOperationType::RecipeConfirmation,
            $requestHash,
            $author,
            $this->stockService,
            fn (StockOperation $operation): array => $this->applyWithin($operation, $lines, $targets, $spices, $author, $recipeName, $mealPlanEntry),
        );
    }

    /**
     * Le cœur transactionnel.
     *
     * Tout est planifié — et vérifié complet — AVANT la moindre écriture : une
     * fois la boucle de consommation commencée, plus rien ne doit pouvoir lever
     * d'exception, sous peine de faire valider une déduction partielle par
     * `StockOperationGuard`, qui traite tout rejet survenant ici comme un rejet
     * propre plutôt que comme une écriture à moitié faite.
     *
     * Le reste des épices est lu sous verrou avant que leurs doses ne soient
     * plafonnées : le plafond décrit un état que personne ne peut plus changer.
     *
     * @param list<ConsumptionLine>                                                     $lines
     * @param list<array{line: ConsumptionLine, variant: HouseholdProductVariant}>      $targets
     * @param array{entries: list<array<string, mixed>>, variants: array<string, HouseholdProductVariant>} $spices
     *
     * @return array<string, mixed>
     *
     * @throws StockConflictException si le plan n'est plus réalisable
     */
    private function applyWithin(
        StockOperation $operation,
        array $lines,
        array $targets,
        array $spices,
        Member $author,
        ?string $recipeName,
        ?MealPlanEntry $mealPlanEntry,
    ): array {
        /** @var array<string, HouseholdProductVariant> $variants */
        $variants = $spices['variants'];
        foreach ($targets as $target) {
            $variants[$target['line']->key] ??= $target['variant'];
        }

        /** @var array<string, array{spice: bool, available: float, unit: Unit}> $stock */
        $stock = [];
        foreach ($variants as $key => $variant) {
            $unit = $this->spiceUnit($variant);
            if (null !== $unit) {
                $stock[$key] = [
                    'spice' => true,
                    'available' => $this->allocator->availableQuantityLocked($variant, $unit),
                    'unit' => $unit,
                ];
            }
        }

        /** @var list<array{variant: HouseholdProductVariant, plan: FefoPlan, spice: bool}> $plans */
        $plans = [];
        $shortages = [];

        foreach ($this->spicePlanner->plan($spices['entries'], $lines, $stock) as $planned) {
            $variant = $variants[$planned->key];
            $plan = $this->allocator->planLocked($variant, $planned->quantity, $planned->unit);

            if (!$planned->spice && !$plan->isComplete()) {
                $shortages[] = [
                    'key' => $variant->getSlug(),
                    'label' => $variant->getCulinaryLabel(),
                    'requested' => $plan->requested,
                    'available' => $plan->allocated,
                    'unit' => $plan->unit->value,
                ];
                continue;
            }

            $plans[] = ['variant' => $variant, 'plan' => $plan, 'spice' => $planned->spice];
        }

        // Tout ou rien : une recette à moitié déduite laisse un stock faux et un
        // utilisateur qui ne sait pas ce qu'il lui reste. Une épice n'y entre
        // jamais : elle est plafonnée à ce qui reste.
        if ([] !== $shortages) {
            throw new StockConflictException(
                'Le stock a changé depuis la proposition : rien n\'a été retiré. Voici ce qui est encore disponible.',
                ['proposal' => $shortages],
            );
        }

        $reason = null !== $recipeName && '' !== $recipeName
            ? sprintf('Recette : %s', $recipeName)
            : 'Recette confirmée';

        foreach ($plans as $entry) {
            foreach ($entry['plan']->allocations as $allocation) {
                $this->stockService->consume(
                    $allocation->item,
                    $allocation->quantity,
                    $allocation->unit,
                    $author,
                    $reason,
                    $operation,
                );
            }
        }

        // La réservation souple est remplacée par la consommation qui vient
        // d'être écrite, dans la même transaction : un plan devenu incomplet
        // aurait déjà levé StockConflictException ci-dessus, avant d'arriver
        // ici — l'entrée ne disparaît jamais sur un échec.
        if (null !== $mealPlanEntry) {
            $this->entityManager->remove($mealPlanEntry);
        }

        return $this->describe($operation, $plans, $recipeName);
    }

    /**
     * @param list<array{variant: HouseholdProductVariant, plan: FefoPlan, spice: bool}> $plans
     *
     * @return array<string, mixed>
     */
    private function describe(StockOperation $operation, array $plans, ?string $recipeName): array
    {
        return [
            'recipeName' => $recipeName,
            'operationKey' => $operation->getOperationKey(),
            'replayed' => false,
            'lines' => array_map(
                fn (array $entry): array => $entry['spice']
                    ? $this->spicePlanner->responseLine($entry['variant'], $entry['plan'])
                    : self::line($entry['variant'], $entry['plan']),
                $plans,
            ),
        ];
    }

    /** @return array<string, mixed> */
    private static function line(HouseholdProductVariant $variant, FefoPlan $plan): array
    {
        return [
            'key' => $variant->getSlug(),
            'label' => $variant->getCulinaryLabel(),
            'requested' => $plan->requested,
            'applied' => $plan->allocated,
            'shortfall' => $plan->shortfall,
            'unit' => $plan->unit->value,
            // Prévient que la déduction s'appuie sur une quantité
            // approximative : elle mérite d'être vérifiée après le repas.
            'quantityWasEstimated' => $plan->drawsOnEstimatedQuantity(),
            'lots' => array_map(
                static fn ($allocation): array => [
                    'stockItemId' => (string) $allocation->item->getId(),
                    'quantity' => $allocation->quantity,
                    'unit' => $allocation->unit->value,
                    'expirationDate' => $allocation->item->getExpirationDate()?->format('Y-m-d'),
                    'expirationIsEstimated' => $allocation->item->isExpirationEstimated(),
                ],
                $plan->allocations,
            ),
        ];
    }

    /**
     * @param list<ConsumptionLine> $lines
     *
     * @return list<array{line: ConsumptionLine, variant: HouseholdProductVariant}>
     */
    private function resolveTargets(Household $household, array $lines): array
    {
        $targets = [];
        $errors = [];

        foreach ($lines as $line) {
            $variant = $this->variants->findOneBySlug($household, $line->key);

            if (null === $variant) {
                $errors[] = sprintf('« %s » ne correspond à aucun aliment de votre inventaire.', $line->label);
                continue;
            }

            if ($variant->getUnitFamily() !== $line->unit->family()) {
                $errors[] = sprintf(
                    '« %s » se compte en %s : une demande en %s ne s\'y applique pas.',
                    $variant->getCulinaryLabel(),
                    mb_strtolower($variant->getUnitFamily()->label()),
                    $line->unit->label(),
                );
                continue;
            }

            $targets[] = ['line' => $line, 'variant' => $variant];
        }

        if ([] !== $errors) {
            throw new StockException(implode(' ', $errors));
        }

        return $targets;
    }

    /**
     * Les entrées `spices` du document dont la clé désigne une épice du foyer.
     *
     * Une clé vide (épice hors stock) ou qui ne désigne pas une épice n'est pas
     * une erreur : la recette se fait sans, rien n'est déduit pour elle.
     *
     * @param array<string, mixed> $recipe
     *
     * @return array{entries: list<array<string, mixed>>, variants: array<string, HouseholdProductVariant>}
     */
    private function resolveSpices(Household $household, array $recipe): array
    {
        $entries = [];
        $variants = [];

        foreach (\is_array($recipe['spices'] ?? null) ? $recipe['spices'] : [] as $spice) {
            $key = \is_array($spice) && \is_string($spice['key'] ?? null) ? trim($spice['key']) : '';
            if ('' === $key) {
                continue;
            }

            $variant = $variants[$key] ?? $this->variants->findOneBySlug($household, $key);
            if (null === $variant || null === $this->spiceUnit($variant)) {
                continue;
            }

            $variants[$key] = $variant;
            $entries[] = $spice;
        }

        return ['entries' => $entries, 'variants' => $variants];
    }

    /**
     * @param list<array<string, mixed>> $entries
     *
     * @return list<string>
     */
    private function spiceSignatures(array $entries): array
    {
        return array_map(
            static fn (array $spice): string => sprintf(
                '%s:%s:%s',
                trim((string) $spice['key']),
                number_format(is_numeric($spice['amount'] ?? null) ? (float) $spice['amount'] : 0.0, 3, '.', ''),
                \is_string($spice['measure'] ?? null) ? $spice['measure'] : '',
            ),
            $entries,
        );
    }

    /**
     * L'unité dans laquelle se lit le reste d'une épice, ou `null` si la variante
     * n'est pas une épice — ou se compte en portions, où une dose n'a pas de sens.
     */
    private function spiceUnit(HouseholdProductVariant $variant): ?Unit
    {
        if (UnitFamily::Serving === $variant->getUnitFamily() || null === $this->spiceRecognizer->recognizeVariant($variant)) {
            return null;
        }

        return $variant->getUnitFamily()->baseUnit();
    }

    /**
     * Dernier rempart alimentaire, exécuté juste avant l'écriture.
     *
     * Le filtrage à la génération ne suffit pas : rien n'empêche une application
     * de confirmer une proposition reçue avant qu'une allergie ne soit déclarée,
     * ou une recette enregistrée des mois plus tôt dont un produit a changé de
     * composition depuis. Le plan de préparation revérifie donc le document
     * complet — exclusions lexicales ET composition structurée des produits —
     * pas seulement le libellé des variantes visées par ce retrait.
     *
     * @param array<string, mixed> $recipe
     */
    private function assertAllowed(Household $household, array $recipe): void
    {
        $guard = $this->guards->for($household);
        $plan = $this->planner->plan($guard, $household->getStrictExclusionLabels(), $household, $recipe);

        if (RecipePlanStatus::Incompatible === $plan->status || RecipePlanStatus::SafetyUnknown === $plan->status) {
            throw new StockException(sprintf(
                'Retrait refusé : %s',
                $plan->reason ?? 'cette recette ne peut plus être confirmée en toute sécurité.',
            ));
        }
    }
}
