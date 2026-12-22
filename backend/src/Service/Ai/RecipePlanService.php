<?php

declare(strict_types=1);

namespace App\Service\Ai;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Enum\Allergen;
use App\Enum\RecipePlanStatus;
use App\Enum\SafetyVerdict;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\DietaryViolation;
use App\Service\Ai\Safety\ExclusionText;
use App\Service\Ai\Safety\ProductAllergenAssessor;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\Food\SpiceAdvisor;
use App\Service\Food\SpiceRecognizer;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;

/**
 * Le plan de préparation ACTUEL d'une recette — recalculé, jamais rejoué.
 *
 * Une recette générée n'est vérifiée qu'une fois, au moment de sa génération.
 * Une recette enregistrée est resservie plus tard, telle quelle, sans que rien
 * ne revérifie si le stock, les exclusions ou les aliments qu'elle nomme ont
 * changé depuis. Ce service comble ce trou : il rejoue le même contrôle
 * lexical qu'à la génération (`RecipeSafetyFilter`), y ajoute un contrôle
 * structuré sur la composition réelle des produits pour les allergies
 * strictes (`ProductAllergenAssessor`), détecte les aliments renommés ou
 * supprimés depuis, et vérifie le stock disponible — le tout en lecture seule.
 *
 * Un seul point d'entrée, appelé à la génération, à l'ouverture d'une recette
 * enregistrée et juste avant sa confirmation : les trois moments voient
 * exactement le même verdict.
 */
final class RecipePlanService
{
    public function __construct(
        private readonly RecipeSafetyFilter $safetyFilter,
        private readonly HouseholdProductVariantRepository $variants,
        private readonly ProductAllergenAssessor $assessor,
        private readonly FefoAllocator $allocator,
        private readonly TextNormalizer $normalizer,
        private readonly SpiceRecognizer $spiceRecognizer,
        private readonly SpiceAdvisor $spiceAdvisor,
    ) {
    }

    /**
     * @param list<string>          $strictLabels exclusions à sévérité allergie à
     *                                             confronter à la composition des produits —
     *                                             foyer et, le cas échéant, demande en cours
     * @param array<string, mixed>  $recipe       document déjà normalisé (`RecipeNormalizer`)
     */
    public function plan(DietaryGuard $guard, array $strictLabels, Household $household, array $recipe): RecipePlan
    {
        $lines = [];
        $resolved = [];
        $labels = [];

        foreach ($this->collectEntries($recipe) as $key => $fallbackLabel) {
            $variant = $this->variants->findOneBySlug($household, $key);

            if (null === $variant) {
                $lines[] = new RecipePlanLine($key, $fallbackLabel, RecipePlanStatus::NeedsReassociation, sprintf(
                    '« %s » ne correspond plus à aucun aliment de votre inventaire actuel.',
                    $fallbackLabel,
                ));
                continue;
            }

            $resolved[$key] = $variant;
            $labels[$key] = $variant->getCulinaryLabel();
        }

        // A spice is deducted by its key like any other food, so its pot gets the
        // same two checks. An unknown key is ignored here, never reassociated.
        $spices = $this->spiceEntries($household, $recipe, $resolved);
        foreach ($spices as $key => $variant) {
            $labels[$key] ??= $variant->getCulinaryLabel();
        }

        // Contrôle lexical : le même que celui appliqué à la génération, rejoué
        // sur le texte de la recette telle qu'elle est affichée aujourd'hui.
        $lexicalViolation = $guard->inspectFields($this->safetyFilter->inspectableFields($recipe, $labels));

        // Contrôle structuré : seulement pour les allergies strictes qu'Open Food
        // Facts modélise. Une préférence ou un régime reste couvert par le seul
        // contrôle lexical, comme avant.
        $strictAllergens = $this->strictAllergens($strictLabels);

        foreach ($resolved + $spices as $key => $variant) {
            $line = $this->assessVariant($key, $labels[$key], $variant, $strictAllergens);
            if (null !== $line) {
                $lines[] = $line;
            }
        }

        // Stock : en lecture seule, sans verrou — un dry-run qui ne fige rien.
        $shortKeys = [];
        $spiceKeys = [];
        foreach ($this->consumptionEntries($recipe) as $consumption) {
            $key = $consumption['key'];
            if (!isset($resolved[$key]) || isset($shortKeys[$key])) {
                continue; // déjà signalé en réassociation, ou déjà en manque.
            }

            // Une épice ne fait jamais acheter tant que le pot n'est pas vide :
            // la confirmation la plafonnera à ce qui reste.
            if ($this->isSpice($resolved[$key])) {
                $spiceKeys[$key] = $resolved[$key];
                continue;
            }

            $stockPlan = $this->allocator->plan($resolved[$key], $consumption['quantity'], $consumption['unit']);

            if (!$stockPlan->isComplete()) {
                $shortKeys[$key] = true;
                $lines[] = new RecipePlanLine($key, $labels[$key], RecipePlanStatus::NeedsShopping, sprintf(
                    '« %s » : %s %s demandé(s), %s disponible(s) actuellement.',
                    $labels[$key],
                    $stockPlan->requested,
                    $stockPlan->unit->label(),
                    $stockPlan->allocated,
                ));
            }
        }

        foreach ($spices as $key => $variant) {
            $spiceKeys[$key] ??= $variant;
        }

        foreach ($spiceKeys as $key => $variant) {
            $line = $this->emptySpiceLine($key, $variant);
            if (null !== $line) {
                $lines[] = $line;
            }
        }

        return $this->summarize(
            $lines,
            $lexicalViolation,
            $strictAllergens,
            $this->spiceAdvisor->advise($household, $guard, $recipe),
        );
    }

    /**
     * Les épices du foyer que nomme `spices` : une clé vide ou qui ne désigne
     * pas une épice est ignorée, la recette se fait sans.
     *
     * @param array<string, mixed>                   $recipe
     * @param array<string, HouseholdProductVariant> $resolved
     *
     * @return array<string, HouseholdProductVariant>
     */
    private function spiceEntries(Household $household, array $recipe, array $resolved): array
    {
        $spices = [];

        foreach (is_array($recipe['spices'] ?? null) ? $recipe['spices'] : [] as $entry) {
            $key = is_array($entry) && is_string($entry['key'] ?? null) ? trim($entry['key']) : '';
            if ('' === $key || isset($spices[$key])) {
                continue;
            }

            $variant = $resolved[$key] ?? $this->variants->findOneBySlug($household, $key);
            if (null !== $variant && $this->isSpice($variant)) {
                $spices[$key] = $variant;
            }
        }

        return $spices;
    }

    private function isSpice(HouseholdProductVariant $variant): bool
    {
        return $this->spiceRecognizer->isStockSpice($variant);
    }

    /**
     * Une épice vide ou sans lot est signalée, sans changer le statut à elle seule :
     * la ligne garde le statut « prête ».
     */
    private function emptySpiceLine(string $key, HouseholdProductVariant $variant): ?RecipePlanLine
    {
        if ($this->allocator->availableQuantity($variant, $variant->getUnitFamily()->baseUnit()) > 0.0001) {
            return null;
        }

        $label = $variant->getCulinaryLabel();

        return new RecipePlanLine($key, $label, RecipePlanStatus::Ready, sprintf(
            '« %s » : le pot est vide. La recette se fait sans, ou avec une autre épice.',
            $label,
        ));
    }

    /** @param list<Allergen> $strictAllergens */
    private function assessVariant(
        string $key,
        string $label,
        HouseholdProductVariant $variant,
        array $strictAllergens,
    ): ?RecipePlanLine {
        foreach ($strictAllergens as $allergen) {
            $verdict = $this->assessor->assess($variant, $allergen);

            if (SafetyVerdict::Incompatible === $verdict) {
                return new RecipePlanLine($key, $label, RecipePlanStatus::Incompatible, sprintf(
                    '« %s » contient %s, exclu par votre foyer.',
                    $label,
                    $allergen->label(),
                ));
            }

            if (SafetyVerdict::Unknown === $verdict) {
                return new RecipePlanLine($key, $label, RecipePlanStatus::SafetyUnknown, sprintf(
                    '« %s » n\'a pas de fiche allergènes vérifiée pour %s : par prudence, cette recette '
                    .'n\'est pas présentée comme sûre.',
                    $label,
                    $allergen->label(),
                ));
            }
        }

        return null;
    }

    /**
     * Chaque clé d'ingrédient une seule fois, qu'elle vienne de l'inventaire
     * utilisé ou de la proposition de consommation.
     *
     * @param array<string, mixed> $recipe
     *
     * @return array<string, string> clé => libellé de repli, avant résolution
     */
    private function collectEntries(array $recipe): array
    {
        $entries = [];

        foreach (['ingredientsFromInventory', 'stockConsumptionProposal'] as $field) {
            foreach (is_array($recipe[$field] ?? null) ? $recipe[$field] : [] as $entry) {
                if (!is_array($entry)) {
                    continue;
                }

                $key = is_string($entry['key'] ?? null) ? trim($entry['key']) : '';
                if ('' === $key || isset($entries[$key])) {
                    continue;
                }

                $entries[$key] = is_string($entry['label'] ?? null) ? $entry['label'] : $key;
            }
        }

        return $entries;
    }

    /**
     * Les lignes de consommation, cumulées par ingrédient comme à la confirmation :
     * deux lignes « riz » demandent la somme des deux, pas la dernière. Des unités
     * de familles différentes pour une même clé ne s'additionnent pas : chacune
     * reste une entrée distincte, contrôlée à part.
     *
     * @param array<string, mixed> $recipe
     *
     * @return list<array{key: string, quantity: float, unit: Unit}>
     */
    private function consumptionEntries(array $recipe): array
    {
        /** @var array<string, array{key: string, quantity: float, unit: Unit}> $entries */
        $entries = [];

        foreach (is_array($recipe['stockConsumptionProposal'] ?? null) ? $recipe['stockConsumptionProposal'] : [] as $entry) {
            if (!is_array($entry)) {
                continue;
            }

            $key = is_string($entry['key'] ?? null) ? trim($entry['key']) : '';
            $unit = Unit::tryFrom((string) ($entry['unit'] ?? ''));
            $quantity = is_numeric($entry['quantity'] ?? null) ? (float) $entry['quantity'] : 0.0;

            if ('' === $key || null === $unit || $quantity <= 0) {
                continue;
            }

            $bucket = $key."\0".$unit->family()->value;
            $existing = $entries[$bucket] ?? null;

            if (null === $existing) {
                $entries[$bucket] = ['key' => $key, 'quantity' => $quantity, 'unit' => $unit];
                continue;
            }

            if ($existing['unit'] === $unit) {
                $entries[$bucket]['quantity'] = round($existing['quantity'] + $quantity, 3);
                continue;
            }

            $entries[$bucket] = [
                'key' => $key,
                'quantity' => round(
                    $existing['quantity'] * $existing['unit']->factorToBase() + $quantity * $unit->factorToBase(),
                    3,
                ),
                'unit' => $unit->baseUnit(),
            ];
        }

        return array_values($entries);
    }

    /**
     * @param list<string> $strictLabels
     *
     * @return list<Allergen>
     */
    private function strictAllergens(array $strictLabels): array
    {
        $byValue = [];

        foreach ($strictLabels as $label) {
            foreach (ExclusionText::parse($label, $this->normalizer) as $element) {
                foreach ($element->families as $allergen) {
                    if ([] !== $allergen->offTags()) {
                        $byValue[$allergen->value] = $allergen;
                    }
                }
            }
        }

        return array_values($byValue);
    }

    /**
     * @param list<RecipePlanLine>       $lines
     * @param list<Allergen>             $strictAllergens
     * @param list<array<string, mixed>> $spiceAdvice
     */
    private function summarize(array $lines, ?DietaryViolation $lexicalViolation, array $strictAllergens, array $spiceAdvice): RecipePlan
    {
        $checkedExclusions = array_map(static fn (Allergen $allergen): string => $allergen->label(), $strictAllergens);

        if (null !== $lexicalViolation) {
            return new RecipePlan(
                RecipePlanStatus::Incompatible,
                sprintf('Cette recette ne respecte plus vos exclusions : %s.', $lexicalViolation->describe()),
                $lines,
                $checkedExclusions,
                new \DateTimeImmutable(),
                $spiceAdvice,
            );
        }

        $status = RecipePlanStatus::Ready;
        $reason = null;

        foreach ($lines as $line) {
            if ($line->status->severity() < $status->severity()) {
                $status = $line->status;
                $reason = $line->detail;
            }
        }

        return new RecipePlan($status, $reason, $lines, $checkedExclusions, new \DateTimeImmutable(), $spiceAdvice);
    }
}
