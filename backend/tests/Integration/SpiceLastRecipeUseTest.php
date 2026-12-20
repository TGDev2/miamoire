<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Entity\StockMovement;
use App\Entity\StockOperation;
use App\Enum\MovementType;
use App\Enum\StockOperationType;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\StockMovementRepository;
use App\Service\Product\VariantIdentity;

/**
 * The query behind `lastUsedDaysAgo`: for each variant of a household, the
 * date of its latest consumption by a recipe confirmation since a given date.
 *
 * Expected shape: `StockMovementRepository::findLastRecipeUseByVariant(Household
 * $household, \DateTimeImmutable $since): array<string, \DateTimeInterface>`,
 * keyed by `(string) $variant->getId()` — the same shape the database-free
 * `App\Tests\Service\Ai\SpiceAwareGenerationTest` gives its double.
 */
class SpiceLastRecipeUseTest extends DatabaseTestCase
{
    private const LAST_USE = 'findLastRecipeUseByVariant';

    private Household $household;

    private int $operations = 0;

    protected function setUp(): void
    {
        parent::setUp();

        $this->household = new Household('Foyer de test');
        $this->entityManager->persist($this->household);
        $this->entityManager->flush();
    }

    public function testOnlyTheLatestRecipeUseOfTheLast180DaysCounts(): void
    {
        $cumin = $this->spice($this->household, 'Cumin moulu', 'cumin-moulu');
        $paprika = $this->spice($this->household, 'Paprika', 'paprika');
        $curcuma = $this->spice($this->household, 'Curcuma', 'curcuma');
        $safran = $this->spice($this->household, 'Safran', 'safran');

        $this->consume($cumin, 40, recipe: true);
        $this->consume($cumin, 12, recipe: true);
        $this->consume($paprika, 3, recipe: false);
        $this->consume($curcuma, 200, recipe: true);

        $other = new Household('Autre foyer');
        $this->entityManager->persist($other);
        $this->entityManager->flush();
        $this->consume($this->spice($other, 'Cumin moulu', 'cumin-moulu'), 1, recipe: true);

        $uses = $this->lastUses(new \DateTimeImmutable('-180 days'));

        self::assertSame([(string) $cumin->getVariant()->getId()], array_keys($uses), 'Only the cumin of this household was used by a recipe in the last 180 days.');
        $usedAt = $uses[(string) $cumin->getVariant()->getId()];
        self::assertInstanceOf(\DateTimeInterface::class, $usedAt);
        self::assertSame(
            (new \DateTimeImmutable('-12 days'))->format('Y-m-d'),
            $usedAt->format('Y-m-d'),
            'The latest recipe use counts, not the first one.',
        );

        self::assertArrayNotHasKey((string) $paprika->getVariant()->getId(), $uses, 'A consumption outside a recipe confirmation is not a recipe use.');
        self::assertArrayNotHasKey((string) $curcuma->getVariant()->getId(), $uses, '200 days ago is outside the window.');
        self::assertArrayNotHasKey((string) $safran->getVariant()->getId(), $uses, 'Never used.');
    }

    /** Witness: today's recipe-use query already sees this fixture as the new one must. */
    public function testTheFixtureIsSeenByTodaysRecipeUseQuery(): void
    {
        $cumin = $this->spice($this->household, 'Cumin moulu', 'cumin-moulu');
        $paprika = $this->spice($this->household, 'Paprika', 'paprika');
        $curcuma = $this->spice($this->household, 'Curcuma', 'curcuma');

        $this->consume($cumin, 12, recipe: true);
        $this->consume($paprika, 3, recipe: false);
        $this->consume($curcuma, 200, recipe: true);

        $repository = static::getContainer()->get(StockMovementRepository::class);
        self::assertInstanceOf(StockMovementRepository::class, $repository);

        self::assertSame(
            [(string) $cumin->getVariant()->getId()],
            $repository->findVariantIdsRecentlyUsedInRecipe($this->household, new \DateTimeImmutable('-180 days')),
        );
    }

    /** @return array<string, mixed> */
    private function lastUses(\DateTimeImmutable $since): array
    {
        $repository = static::getContainer()->get(StockMovementRepository::class);
        self::assertInstanceOf(StockMovementRepository::class, $repository);
        self::assertTrue(
            method_exists($repository, self::LAST_USE),
            sprintf('StockMovementRepository::%s() does not exist yet: the latest recipe use of each variant, over 180 days.', self::LAST_USE),
        );

        $uses = $repository->{self::LAST_USE}($this->household, $since);
        self::assertIsArray($uses);

        return $uses;
    }

    private function spice(Household $household, string $name, string $slug): StockItem
    {
        $identity = VariantIdentity::of($slug, Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($household, $name, $identity, $slug);
        $lot = new StockItem($household, $variant, 40.0, Unit::Gram, StorageLocation::Pantry);

        $this->entityManager->persist($variant);
        $this->entityManager->persist($lot);
        $this->entityManager->flush();

        return $lot;
    }

    /** A consumption of 1 g, `$daysAgo` days ago, by a recipe confirmation or by hand. */
    private function consume(StockItem $lot, int $daysAgo, bool $recipe): void
    {
        $operation = null;
        if ($recipe) {
            $operation = new StockOperation($lot->getHousehold(), sprintf('recipe-%d', ++$this->operations), StockOperationType::RecipeConfirmation, 'hash');
            $this->entityManager->persist($operation);
        }

        $movement = new StockMovement($lot, MovementType::Consumption, 1.0, Unit::Gram, 39.0, 'test', null, $operation);
        $this->entityManager->persist($movement);
        $this->entityManager->flush();

        $this->entityManager->getConnection()->executeStatement(
            'UPDATE stock_movement SET created_at = ? WHERE id = ?',
            [(new \DateTimeImmutable(sprintf('-%d days', $daysAgo)))->format('Y-m-d H:i:s'), $movement->getId()->toRfc4122()],
        );
    }
}
