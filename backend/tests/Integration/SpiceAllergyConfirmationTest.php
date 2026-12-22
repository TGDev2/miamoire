<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Entity\Product;
use App\Entity\StockItem;
use App\Enum\ExclusionSeverity;
use App\Enum\ProductSource;
use App\Enum\Unit;
use App\Exception\StockException;
use App\Service\Ai\RecipeConfirmationService;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * In a household with a strict mustard allergy, confirming a recipe never
 * deducts a spice pot that declares mustard, nor one of unknown composition.
 *
 * The rules themselves are proven without a database by
 * {@see \App\Tests\Service\RecipePlanSpiceSafetyTest}; what is read back here is
 * the stock after the refusal.
 */
class SpiceAllergyConfirmationTest extends DatabaseTestCase
{
    private RecipeConfirmationService $service;
    private Household $household;
    private Member $member;
    private HouseholdProductVariant $rice;
    private StockItem $riceLot;

    protected function setUp(): void
    {
        parent::setUp();

        /** @var RecipeConfirmationService $service */
        $service = static::getContainer()->get(RecipeConfirmationService::class);
        $this->service = $service;

        $this->household = $this->makeHousehold();
        $this->household->setDietaryExclusions([['label' => 'Moutarde', 'severity' => ExclusionSeverity::Allergy->value]]);
        $this->member = $this->makeMember($this->household);

        // A checked record: the rice is never the reason of a refusal.
        $this->rice = $this->makeVariant($this->household, 'Riz', Unit::Gram);
        $this->rice->setProduct($this->sheet('Riz', []));
        $this->riceLot = $this->makeLot($this->household, $this->rice, 500, Unit::Gram, '+300 days');
    }

    /** @param list<string>|null $allergensTags null: no product record */
    #[DataProvider('refusedPots')]
    public function testARefusedPotLeavesTheWholeStockUntouched(?array $allergensTags): void
    {
        $pot = $this->pot($allergensTags);

        $message = null;
        try {
            $this->confirm($pot->getVariant());
        } catch (StockException $refusal) {
            $message = $refusal->getMessage();
        }

        self::assertNotNull($message, 'The confirmation must refuse to deduct this spice pot.');
        self::assertStringStartsWith('Retrait refusé : ', $message);
        self::assertEqualsWithDelta(40.0, $this->remainingInDatabase($pot), 0.001, 'The pot keeps its 40 g.');
        self::assertEqualsWithDelta(500.0, $this->remainingInDatabase($this->riceLot), 0.001, 'The rice is not deducted either.');
        self::assertSame(0, $this->movementCount(), 'A refusal writes no movement.');
    }

    /** @return iterable<string, array{list<string>|null}> */
    public static function refusedPots(): iterable
    {
        yield 'the record declares mustard' => [['en:mustard']];
        yield 'no product record' => [null];
    }

    public function testAPotWhoseRecordDeclaresNoAllergenIsDeducted(): void
    {
        $pot = $this->pot([]);

        $this->confirm($pot->getVariant());

        self::assertEqualsWithDelta(32.5, $this->remainingInDatabase($pot), 0.001, '40 g minus one tablespoon (7.5 g).');
        self::assertGreaterThan(0, $this->movementCount(), 'Witness: the counter sees the movements of an accepted confirmation.');
    }

    // --- Tooling ----------------------------------------------------------------

    /** @param list<string>|null $allergensTags null: typed by hand, without a product record */
    private function pot(?array $allergensTags): StockItem
    {
        $variant = $this->makeVariant($this->household, 'Garam masala', Unit::Gram);
        if (null !== $allergensTags) {
            $variant->setProduct($this->sheet('Garam masala', $allergensTags));
        }

        $pot = $this->makeLot($this->household, $variant, 40, Unit::Gram, '+300 days');
        $this->entityManager->flush();

        return $pot;
    }

    /** @param list<string> $allergensTags */
    private function sheet(string $name, array $allergensTags): Product
    {
        $product = new Product($name, str_replace(' ', '-', mb_strtolower($name)), ProductSource::OpenFoodFacts);
        $product->setAllergensTags($allergensTags);
        $this->entityManager->persist($product);

        return $product;
    }

    /** Confirms a recipe that takes 100 g of rice and one tablespoon of the pot. */
    private function confirm(HouseholdProductVariant $spice): void
    {
        $proposal = [['key' => $this->rice->getSlug(), 'label' => 'Riz', 'quantity' => 100, 'unit' => 'g']];

        $this->service->confirm(
            $this->household,
            $this->member,
            $proposal,
            'Riz parfumé',
            'operation-key-spice-allergy-0001',
            [
                'schemaVersion' => 2,
                'recipeName' => 'Riz parfumé',
                'feasibility' => 'ready',
                'servings' => 2,
                'preparationTime' => 20,
                'summary' => 'Un riz simple.',
                'includesSideDish' => false,
                'ingredientsFromInventory' => [
                    ['key' => $this->rice->getSlug(), 'label' => 'Riz', 'quantity' => 100, 'unit' => 'g', 'essential' => true],
                ],
                'missingIngredients' => [],
                'substitutions' => [],
                'steps' => ['Faire cuire le riz.'],
                'stepDetails' => [],
                'spices' => [[
                    'label' => 'Garam masala',
                    'key' => $spice->getSlug(),
                    'amount' => 1,
                    'measure' => 'tablespoon',
                    'step' => 1,
                    'technique' => 'stir_in_off_heat',
                    'how' => 'Mélanger hors du feu.',
                ]],
                'stockConsumptionProposal' => $proposal,
            ],
        );
    }

    /** Every movement of the test database, purged before each test. */
    private function movementCount(): int
    {
        return (int) $this->secondConnection()->fetchOne('SELECT COUNT(*) FROM stock_movement');
    }
}
