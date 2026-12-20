<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Enum\RecipePlanStatus;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipePlan;
use App\Service\Ai\RecipePlanLine;
use App\Service\Ai\RecipePlanService;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceAdvisor;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\ProductAllergenAssessor;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\TestCase;

/**
 * README « Une confirmation de recette ne peut pas déduire deux fois » (3.
 * Honnêteté) : les lignes d'un même ingrédient sont cumulées avant de
 * regarder le stock, y compris quand elles sont écrites dans deux unités de la
 * même famille ou réparties sur plus de deux lignes.
 */
class RecipePlanMergedLinesTest extends TestCase
{
    private Household $household;
    private TextNormalizer $normalizer;

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
        $this->normalizer = new TextNormalizer();
    }

    public function testTwoLinesOfTheSameFoodAreReadyOnlyWhenTheStockCoversTheirSum(): void
    {
        $lines = [[200, 'g'], [100, 'g']];

        self::assertSame(
            RecipePlanStatus::NeedsShopping,
            $this->planWithStock(250, $lines)->status,
            'Riz 200 g + 100 g doivent etre cumules : 300 g demandes pour 250 g en stock.',
        );
        self::assertSame(
            RecipePlanStatus::Ready,
            $this->planWithStock(300, $lines)->status,
            'Riz 200 g + 100 g : 300 g en stock suffisent.',
        );
    }

    public function testLinesInConvertibleUnitsAreAddedUpBeforeCheckingTheStock(): void
    {
        $lines = [[0.2, 'kg'], [100, 'g']];

        self::assertSame(
            RecipePlanStatus::NeedsShopping,
            $this->planWithStock(250, $lines)->status,
            'Riz 0,2 kg + 100 g doivent etre cumules en 300 g : 250 g en stock ne suffisent pas.',
        );
        self::assertSame(
            RecipePlanStatus::Ready,
            $this->planWithStock(300, $lines)->status,
            'Riz 0,2 kg + 100 g : 300 g en stock suffisent.',
        );
    }

    public function testTheShortageIsReportedOnceWithTheSummedQuantity(): void
    {
        $plan = $this->planWithStock(250, [[200, 'g'], [100, 'g']]);

        $shortages = array_values(array_filter(
            $plan->lines,
            static fn (RecipePlanLine $line): bool => 'riz' === $line->key
                && RecipePlanStatus::NeedsShopping === $line->status,
        ));

        self::assertCount(
            1,
            $shortages,
            'Riz 200 g + 100 g pour 250 g en stock : une seule ligne de courses attendue pour la cle riz.',
        );
        self::assertNotNull($shortages[0]->detail);
        self::assertStringContainsString('300', $shortages[0]->detail, 'Le detail doit annoncer les 300 g cumules demandes.');
        self::assertStringContainsString('250', $shortages[0]->detail, 'Le detail doit annoncer les 250 g disponibles.');
    }

    public function testThreeLinesOfTheSameFoodAreAddedUpBeforeCheckingTheStock(): void
    {
        $lines = [[100, 'g'], [100, 'g'], [100, 'g']];

        self::assertSame(
            RecipePlanStatus::NeedsShopping,
            $this->planWithStock(250, $lines)->status,
            'Trois lignes riz de 100 g doivent etre cumulees : 300 g demandes pour 250 g en stock.',
        );
        self::assertSame(
            RecipePlanStatus::Ready,
            $this->planWithStock(300, $lines)->status,
            'Trois lignes riz de 100 g : 300 g en stock suffisent.',
        );
    }

    /**
     * Une recette dont la proposition de consommation porte plusieurs lignes
     * « riz », planifiée contre un seul lot de riz en grammes.
     *
     * @param list<array{0: int|float, 1: string}> $consumption quantité et unité de chaque ligne
     */
    private function planWithStock(float $gramsInStock, array $consumption): RecipePlan
    {
        $identity = VariantIdentity::of('riz', Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($this->household, 'riz', $identity, $identity->slugBase());
        $lot = new StockItem($this->household, $variant, $gramsInStock, Unit::Gram, StorageLocation::Pantry);

        $variants = $this->createMock(HouseholdProductVariantRepository::class);
        $variants->method('findOneBySlug')->willReturnCallback(
            static fn (Household $household, string $slug) => 'riz' === $slug ? $variant : null,
        );
        $stockItems = $this->createMock(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturn([$lot]);

        $planner = new RecipePlanService(
            new RecipeSafetyFilter(),
            $variants,
            new ProductAllergenAssessor(),
            new FefoAllocator($stockItems, new UnitConverter()),
            $this->normalizer,
            new SpiceRecognizer(new FoodTermMatcher($this->normalizer), $this->normalizer, new SpiceLexicon()),
            new SpiceAdvisor($stockItems, $variants, new SpiceRecognizer(new FoodTermMatcher($this->normalizer), $this->normalizer, new SpiceLexicon())),
        );

        $recipe = [
            'recipeName' => 'Riz pilaf',
            'summary' => 'Un accompagnement.',
            'ingredientsFromInventory' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 300, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Cuire le riz.'],
            'stockConsumptionProposal' => array_map(
                static fn (array $line): array => ['key' => 'riz', 'label' => 'Riz', 'quantity' => $line[0], 'unit' => $line[1]],
                $consumption,
            ),
        ];

        return $planner->plan(new DietaryGuard($this->normalizer, []), [], $this->household, $recipe);
    }
}
