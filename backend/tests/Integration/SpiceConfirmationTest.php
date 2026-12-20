<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Entity\StockItem;
use App\Enum\SpiceLevel;
use App\Enum\Unit;
use App\Exception\StockConflictException;
use App\Service\Ai\RecipeConfirmationService;

/**
 * Une recette confirmée fait baisser le niveau des épices qu'elle utilise,
 * sans jamais bloquer tant que le pot n'est pas vide.
 *
 * Ce que seule une vraie base montre : le mouvement écrit, la quantité restante
 * relue hors du cache d'entités, le tout ou rien d'une transaction et le rejeu
 * d'une même clé. Les règles pures (doses, plafonnement, dédoublonnage) sont
 * prouvées sans base par `App\Tests\Service\Ai\SpiceConsumptionTest`.
 */
class SpiceConfirmationTest extends DatabaseTestCase
{
    private RecipeConfirmationService $service;
    private Household $household;
    private Member $member;
    private HouseholdProductVariant $tomatoes;
    private StockItem $tomatoLot;
    private HouseholdProductVariant $cumin;
    private StockItem $cuminPot;

    protected function setUp(): void
    {
        parent::setUp();

        /** @var RecipeConfirmationService $service */
        $service = static::getContainer()->get(RecipeConfirmationService::class);
        $this->service = $service;

        $this->household = $this->makeHousehold();
        $this->member = $this->makeMember($this->household);
        $this->tomatoes = $this->makeVariant($this->household, 'Tomates', Unit::Gram);
        $this->tomatoLot = $this->makeLot($this->household, $this->tomatoes, 500, Unit::Gram, '+3 days');
        $this->cumin = $this->makeVariant($this->household, 'Cumin moulu', Unit::Gram);
        $this->cuminPot = $this->makeLot($this->household, $this->cumin, 40, Unit::Gram, '+300 days');

        $this->entityManager->flush();
    }

    /** Un pot plein, deux cuillères à soupe (15 g) : le pot descend, un mouvement le dit. */
    public function testAConfirmedRecipeLowersAFullPotWithAConsumptionMovement(): void
    {
        self::assertSame(SpiceLevel::Full, SpiceLevel::of($this->cuminPot), 'Le pot part plein.');

        $result = $this->confirm(
            [$this->tomatoLine(200)],
            [$this->spice($this->cumin, 2.0, 'tablespoon')],
            'operation-key-spice-0001',
        );

        self::assertEqualsWithDelta(25.0, $this->remainingInDatabase($this->cuminPot), 0.001, '40 g − 15 g.');
        self::assertEqualsWithDelta(300.0, $this->remainingInDatabase($this->tomatoLot), 0.001);

        $level = SpiceLevel::fromRatio($this->remainingInDatabase($this->cuminPot) / 40.0);
        self::assertNotSame(SpiceLevel::Full, $level, 'Le pot n\'est plus plein.');

        $movements = $this->movementsOf($this->cuminPot);
        self::assertCount(1, $movements, 'Une épice déduite laisse un mouvement.');
        self::assertSame('consumption', $movements[0]['type']);
        self::assertSame('Recette : Tomates au cumin', $movements[0]['reason']);
        self::assertEqualsWithDelta(-15.0, (float) $movements[0]['quantity'], 0.001);

        $line = $this->lineFor($result, $this->cumin);
        self::assertEqualsWithDelta(15.0, (float) $line['applied'], 0.001);
        self::assertEqualsWithDelta(0.0, (float) $line['shortfall'], 0.001);
        self::assertSame($level->value, $line['spiceLevelAfter']);
    }

    /** Presque vide : la dose prend ce qui reste, la confirmation passe. */
    public function testAnAlmostEmptySpiceDoesNotBlockTheConfirmation(): void
    {
        $this->setRemaining($this->cuminPot, 1.0);

        $result = $this->confirm(
            [$this->tomatoLine(200)],
            [$this->spice($this->cumin, 1.0, 'teaspoon')],
            'operation-key-spice-0002',
        );

        self::assertEqualsWithDelta(0.0, $this->remainingInDatabase($this->cuminPot), 0.001, 'Le gramme restant est pris.');
        self::assertEqualsWithDelta(300.0, $this->remainingInDatabase($this->tomatoLot), 0.001, 'Le reste de la recette est déduit.');

        $line = $this->lineFor($result, $this->cumin);
        self::assertEqualsWithDelta(1.0, (float) $line['applied'], 0.001);
        self::assertEqualsWithDelta(0.0, (float) $line['shortfall'], 0.001, 'Une épice n\'est jamais un manque.');
        self::assertSame(SpiceLevel::Empty->value, $line['spiceLevelAfter']);
    }

    /** Une épice du foyer sans aucun lot : signalée à 0, sans bloquer. */
    public function testASpiceWithNothingLeftDoesNotBlockTheConfirmation(): void
    {
        $paprika = $this->makeVariant($this->household, 'Paprika fumé', Unit::Gram);
        $this->entityManager->flush();

        $result = $this->confirm(
            [$this->tomatoLine(200)],
            [$this->spice($paprika, 1.0, 'teaspoon'), $this->spice($this->cumin, 1.0, 'teaspoon')],
            'operation-key-spice-0003',
        );

        self::assertEqualsWithDelta(300.0, $this->remainingInDatabase($this->tomatoLot), 0.001);
        self::assertEqualsWithDelta(37.5, $this->remainingInDatabase($this->cuminPot), 0.001, 'Les épices du document sont déduites malgré le paprika absent.');

        $line = $this->lineFor($result, $paprika);
        self::assertEqualsWithDelta(0.0, (float) $line['applied'], 0.001);
        self::assertEqualsWithDelta(0.0, (float) $line['shortfall'], 0.001);
    }

    /** Une ancienne application ou une recette v1 qui vise une épice : plafonnée, jamais un manque. */
    public function testAProposalLineOnASpiceIsCappedInsteadOfBlocking(): void
    {
        $this->setRemaining($this->cuminPot, 1.0);

        $result = $this->service->confirm(
            $this->household,
            $this->member,
            [$this->tomatoLine(200), ['key' => $this->cumin->getSlug(), 'label' => 'Cumin moulu', 'quantity' => 5, 'unit' => 'g']],
            'Tomates au cumin',
            'operation-key-spice-0004',
            [],
        );

        self::assertFalse($result['replayed']);
        self::assertEqualsWithDelta(0.0, $this->remainingInDatabase($this->cuminPot), 0.001);
        self::assertEqualsWithDelta(300.0, $this->remainingInDatabase($this->tomatoLot), 0.001);
    }

    /** Un aliment ordinaire qui manque bloque toujours tout, épices comprises. */
    public function testAMissingOrdinaryLineStillWritesNothingAtAll(): void
    {
        try {
            $this->confirm(
                [$this->tomatoLine(900)],
                [$this->spice($this->cumin, 1.0, 'teaspoon')],
                'operation-key-spice-0005',
            );
            self::fail('Un aliment ordinaire en manque doit refuser la confirmation.');
        } catch (StockConflictException $conflict) {
            self::assertSame($this->tomatoes->getSlug(), $conflict->getContext()['proposal'][0]['key']);
        }

        self::assertEqualsWithDelta(500.0, $this->remainingInDatabase($this->tomatoLot), 0.001);
        self::assertEqualsWithDelta(40.0, $this->remainingInDatabase($this->cuminPot), 0.001, 'L\'épice non plus n\'est pas déduite.');
        self::assertCount(0, $this->movementsOf($this->cuminPot));
    }

    /** Dans les deux listes : seule la dose de `spices` est déduite. */
    public function testASpiceInBothListsIsDeductedOnce(): void
    {
        $result = $this->confirm(
            [$this->tomatoLine(200), ['key' => $this->cumin->getSlug(), 'label' => 'Cumin moulu', 'quantity' => 10, 'unit' => 'g']],
            [$this->spice($this->cumin, 1.0, 'teaspoon')],
            'operation-key-spice-0006',
        );

        self::assertEqualsWithDelta(37.5, $this->remainingInDatabase($this->cuminPot), 0.001, '40 g − 2,5 g, une seule fois.');
        self::assertCount(1, array_filter(
            $result['lines'],
            fn (array $line): bool => $this->cumin->getSlug() === $line['key'],
        ));
    }

    /** Rejouer la même clé ne déduit pas l'épice une seconde fois. */
    public function testReplayingTheSameKeyDeductsTheSpiceOnlyOnce(): void
    {
        $first = $this->confirm([$this->tomatoLine(200)], [$this->spice($this->cumin, 2.0, 'tablespoon')], 'operation-key-spice-0007');
        $second = $this->confirm([$this->tomatoLine(200)], [$this->spice($this->cumin, 2.0, 'tablespoon')], 'operation-key-spice-0007');

        self::assertFalse($first['replayed']);
        self::assertTrue($second['replayed']);
        self::assertEqualsWithDelta(25.0, $this->remainingInDatabase($this->cuminPot), 0.001, 'Une seule déduction de l\'épice.');
        self::assertCount(1, $this->movementsOf($this->cuminPot));
        self::assertSame($first['lines'], $second['lines']);
    }

    // --- Outillage --------------------------------------------------------------

    /**
     * Confirme une recette v2 : la proposition envoyée par l'application et le
     * document, qui porte les épices.
     *
     * @param list<array<string, mixed>> $proposal
     * @param list<array<string, mixed>> $spices
     *
     * @return array<string, mixed>
     */
    private function confirm(array $proposal, array $spices, string $operationKey): array
    {
        $recipe = [
            'schemaVersion' => 2,
            'recipeName' => 'Tomates au cumin',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 20,
            'summary' => 'Des tomates fondantes.',
            'includesSideDish' => false,
            'ingredientsFromInventory' => [
                ['key' => $this->tomatoes->getSlug(), 'label' => 'Tomates', 'quantity' => 200, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Faire chauffer l\'huile.', 'Ajouter les tomates.'],
            'stepDetails' => [],
            'spices' => $spices,
            'stockConsumptionProposal' => $proposal,
        ];

        return $this->service->confirm(
            $this->household,
            $this->member,
            $proposal,
            'Tomates au cumin',
            $operationKey,
            $recipe,
        );
    }

    /** @return array<string, mixed> */
    private function tomatoLine(float $quantity): array
    {
        return ['key' => $this->tomatoes->getSlug(), 'label' => 'Tomates', 'quantity' => $quantity, 'unit' => 'g'];
    }

    /** @return array<string, mixed> */
    private function spice(HouseholdProductVariant $variant, float $amount, string $measure): array
    {
        return [
            'label' => $variant->getName(),
            'key' => $variant->getSlug(),
            'amount' => $amount,
            'measure' => $measure,
            'step' => 1,
            'technique' => 'bloom_in_fat',
            'how' => 'Le faire chauffer 30 secondes dans l\'huile.',
        ];
    }

    private function setRemaining(StockItem $item, float $remaining): void
    {
        $item->setRemainingQuantity($remaining);
        $this->entityManager->flush();
    }

    /**
     * @param array<string, mixed> $result
     *
     * @return array<string, mixed>
     */
    private function lineFor(array $result, HouseholdProductVariant $variant): array
    {
        self::assertIsArray($result['lines'] ?? null);

        $matching = array_values(array_filter(
            $result['lines'],
            static fn (array $line): bool => $variant->getSlug() === ($line['key'] ?? null),
        ));
        self::assertCount(1, $matching, sprintf('La réponse doit porter une ligne pour « %s ».', $variant->getName()));

        return $matching[0];
    }

    /** @return list<array{type: string, reason: ?string, quantity: float|string}> */
    private function movementsOf(StockItem $item): array
    {
        /** @var list<array{type: string, reason: ?string, quantity: float|string}> $rows */
        $rows = $this->secondConnection()->fetchAllAssociative(
            'SELECT type, reason, quantity FROM stock_movement WHERE stock_item_id = ? ORDER BY created_at',
            [(string) $item->getId()],
        );

        return $rows;
    }
}
