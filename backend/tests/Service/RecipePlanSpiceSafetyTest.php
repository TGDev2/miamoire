<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Product;
use App\Entity\StockItem;
use App\Enum\ExclusionSeverity;
use App\Enum\ProductSource;
use App\Enum\RecipePlanStatus;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipePlan;
use App\Service\Ai\RecipePlanLine;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\Safety\DietaryGuardFactory;
use App\Service\Ai\Safety\ProductAllergenAssessor;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceAdvisor;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The pot a recipe's spice designates by its key goes through the same
 * exclusion checks as any other food: its allergen record for a strict
 * allergy, and its real label for every exclusion.
 */
class RecipePlanSpiceSafetyTest extends TestCase
{
    private const BLEND = 'garam-masala';
    private const BLEND_REFUSED = '« Garam masala » contient Moutarde, exclu par votre foyer.';

    private Household $household;
    private TextNormalizer $normalizer;

    /** @var array<string, HouseholdProductVariant> by the key a recipe uses */
    private array $variants = [];

    /** @var array<string, list<StockItem>> by the key a recipe uses */
    private array $lots = [];

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
        $this->normalizer = new TextNormalizer();
    }

    // --- The allergen record of the pot -----------------------------------------

    /** Witness: written as an ordinary ingredient, the same pot is already refused, with this very line. */
    public function testTheRefusedLineIsTheOneOfAnOrdinaryIngredient(): void
    {
        $this->stock(self::BLEND, 'Garam masala', $this->sheet(['en:mustard']));
        $this->exclude('moutarde', ExclusionSeverity::Allergy);

        $plan = $this->plan([], [$this->ingredient(self::BLEND, 'Garam masala')]);

        self::assertSame(RecipePlanStatus::Incompatible, $plan->status);
        self::assertBlendIsRefusedOnce($plan);
    }

    public function testAPotDeclaringTheAllergenIsRefusedWithItsOwnLine(): void
    {
        $this->stock(self::BLEND, 'Garam masala', $this->sheet(['en:mustard']));
        $this->exclude('moutarde', ExclusionSeverity::Allergy);

        $plan = $this->plan([$this->spice(self::BLEND, 'Garam masala')]);

        self::assertSame(
            RecipePlanStatus::Incompatible,
            $plan->status,
            'A spice pot declaring the excluded allergen must make the recipe incompatible.',
        );
        self::assertBlendIsRefusedOnce($plan);
    }

    public function testAPotWithoutARecordCannotBeCheckedForAStrictAllergy(): void
    {
        $this->stock(self::BLEND, 'Garam masala', null);
        $this->exclude('moutarde', ExclusionSeverity::Allergy);

        self::assertSame(
            RecipePlanStatus::SafetyUnknown,
            $this->plan([], [$this->ingredient(self::BLEND, 'Garam masala')])->status,
            'Witness: as an ordinary ingredient, this pot is already unverifiable.',
        );
        self::assertSame(
            RecipePlanStatus::SafetyUnknown,
            $this->plan([$this->spice(self::BLEND, 'Garam masala')])->status,
            'As a spice, a pot of unknown composition must be unverifiable too.',
        );
    }

    #[DataProvider('exclusionsThatReadNoRecord')]
    public function testAPotWithoutARecordStaysReadyWhenNoRecordIsNeeded(string $exclusion, ExclusionSeverity $severity): void
    {
        $this->stock(self::BLEND, 'Garam masala', null);
        $this->exclude($exclusion, $severity);

        self::assertSame(
            RecipePlanStatus::Ready,
            $this->plan([$this->spice(self::BLEND, 'Garam masala')])->status,
        );
    }

    /** @return iterable<string, array{string, ExclusionSeverity}> */
    public static function exclusionsThatReadNoRecord(): iterable
    {
        yield 'mustard as a diet' => ['moutarde', ExclusionSeverity::Diet];
        yield 'mustard as a preference' => ['moutarde', ExclusionSeverity::Preference];
        yield 'a typed food that is no known allergen' => ['brocoli', ExclusionSeverity::Allergy];
    }

    // --- The real label of the pot ----------------------------------------------

    #[DataProvider('severities')]
    public function testASpiceIsJudgedOnTheRealLabelOfItsPotWhateverTheSeverity(ExclusionSeverity $severity): void
    {
        $this->stock('graines-de-moutarde', 'Graines de moutarde', $this->sheet([]));
        $this->exclude('moutarde', $severity);

        $plan = $this->plan([$this->spice('graines-de-moutarde', 'Petites graines dorées')]);

        self::assertSame(
            RecipePlanStatus::Incompatible,
            $plan->status,
            'The real label of the pot names the excluded food: the recipe must be incompatible.',
        );
        self::assertStringStartsWith('Cette recette ne respecte plus vos exclusions', (string) $plan->reason);
    }

    /** @return iterable<string, array{ExclusionSeverity}> */
    public static function severities(): iterable
    {
        foreach (ExclusionSeverity::cases() as $severity) {
            yield $severity->value => [$severity];
        }
    }

    // --- Entries that designate no spice of the household -------------------------

    /**
     * Ignored alone, and still ignored next to a pot that is refused: the only
     * line of the plan is the pot's.
     */
    #[DataProvider('keysThatDesignateNoSpice')]
    public function testAnEntryThatDesignatesNoSpiceAddsNothingToThePlan(string $key): void
    {
        $this->stock(self::BLEND, 'Garam masala', $this->sheet(['en:mustard']));
        // Without a record: it would be unverifiable if it were checked.
        $this->stock('riz', 'Riz', null);
        $this->exclude('moutarde', ExclusionSeverity::Allergy);
        $ignored = $this->spice($key, 'Poudre du marché');

        $alone = $this->plan([$ignored]);
        self::assertSame([], $alone->lines);
        self::assertSame(RecipePlanStatus::Ready, $alone->status);

        $withThePot = $this->plan([$ignored, $this->spice(self::BLEND, 'Garam masala')]);
        self::assertSame(
            [self::BLEND],
            array_map(static fn (RecipePlanLine $line): string => $line->key, $withThePot->lines),
            'The refused pot must have the only line of the plan.',
        );
        self::assertSame(RecipePlanStatus::Incompatible, $withThePot->status);
    }

    /** @return iterable<string, array{string}> */
    public static function keysThatDesignateNoSpice(): iterable
    {
        yield 'no key' => [''];
        yield 'an unknown key' => ['epice-disparue'];
        yield 'a food that is not a spice' => ['riz'];
    }

    // --- One line per key ---------------------------------------------------------

    public function testAKeyInBothListsGivesASingleExclusionLine(): void
    {
        $this->stock(self::BLEND, 'Garam masala', $this->sheet(['en:mustard']));
        $this->exclude('moutarde', ExclusionSeverity::Allergy);
        $spices = [$this->spice(self::BLEND, 'Garam masala')];

        self::assertBlendIsRefusedOnce($this->plan($spices, [$this->ingredient(self::BLEND, 'Garam masala')]));
        self::assertBlendIsRefusedOnce($this->plan($spices));
    }

    // --- Empty pots ---------------------------------------------------------------

    public function testAnEmptyPotWithoutTheAllergenKeepsItsLineAndTheRecipeReady(): void
    {
        $this->stock(self::BLEND, 'Garam masala', $this->sheet([]), quantity: null);
        $this->exclude('moutarde', ExclusionSeverity::Allergy);

        $plan = $this->plan([$this->spice(self::BLEND, 'Garam masala')]);

        $lines = self::linesOf($plan, self::BLEND);
        self::assertCount(1, $lines);
        self::assertSame(RecipePlanStatus::Ready, $lines[0]->status);
        self::assertStringContainsString('le pot est vide', (string) $lines[0]->detail);
        self::assertSame(RecipePlanStatus::Ready, $plan->status);
    }

    /** @param list<string>|null $allergensTags null: no product record */
    #[DataProvider('recordsThatStopTheRecipe')]
    public function testAnEmptyPotIsJudgedLikeAFullOne(?array $allergensTags, RecipePlanStatus $expected): void
    {
        $this->stock(self::BLEND, 'Garam masala', null === $allergensTags ? null : $this->sheet($allergensTags), quantity: null);
        $this->exclude('moutarde', ExclusionSeverity::Allergy);

        self::assertSame(
            $expected,
            $this->plan([$this->spice(self::BLEND, 'Garam masala')])->status,
            'An empty pot must be judged by the exclusions like a full one.',
        );
    }

    /** @return iterable<string, array{list<string>|null, RecipePlanStatus}> */
    public static function recordsThatStopTheRecipe(): iterable
    {
        yield 'no record' => [null, RecipePlanStatus::SafetyUnknown];
        yield 'a record declaring the allergen' => [['en:mustard'], RecipePlanStatus::Incompatible];
    }

    // --- Tooling --------------------------------------------------------------------

    private static function assertBlendIsRefusedOnce(RecipePlan $plan): void
    {
        $refused = array_values(array_filter(
            self::linesOf($plan, self::BLEND),
            static fn (RecipePlanLine $line): bool => RecipePlanStatus::Incompatible === $line->status,
        ));

        self::assertCount(1, $refused, 'The plan must carry exactly one incompatible line for the pot.');
        self::assertSame(self::BLEND_REFUSED, $refused[0]->detail);
    }

    /** @return list<RecipePlanLine> */
    private static function linesOf(RecipePlan $plan, string $key): array
    {
        return array_values(array_filter(
            $plan->lines,
            static fn (RecipePlanLine $line): bool => $key === $line->key,
        ));
    }

    /** @param float|null $quantity null: no lot left */
    private function stock(string $key, string $name, ?Product $product, ?float $quantity = 40): void
    {
        $identity = VariantIdentity::of($key, Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($this->household, $name, $identity, $identity->slugBase());
        $variant->setProduct($product);

        $this->variants[$key] = $variant;
        $this->lots[$key] = null === $quantity
            ? []
            : [new StockItem($this->household, $variant, $quantity, Unit::Gram, StorageLocation::Pantry)];
    }

    /** @param list<string> $allergensTags */
    private function sheet(array $allergensTags): Product
    {
        $product = new Product('Fiche de test', 'fiche-de-test', ProductSource::OpenFoodFacts);
        $product->setAllergensTags($allergensTags);

        return $product;
    }

    private function exclude(string $label, ExclusionSeverity $severity): void
    {
        $this->household->setDietaryExclusions([['label' => $label, 'severity' => $severity->value]]);
    }

    /**
     * @param list<array<string, mixed>> $spices
     * @param list<array<string, mixed>> $ingredients
     */
    private function plan(array $spices, array $ingredients = []): RecipePlan
    {
        $variants = $this->createStub(HouseholdProductVariantRepository::class);
        $variants->method('findOneBySlug')->willReturnCallback(
            fn (Household $household, string $key): ?HouseholdProductVariant => $this->variants[$key] ?? null,
        );
        $stockItems = $this->createStub(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturnCallback(
            fn (HouseholdProductVariant $variant): array => $this->lots[(string) array_search($variant, $this->variants, true)] ?? [],
        );
        $stockItems->method('findAvailable')->willReturn(array_merge(...array_values($this->lots)));
        $recognizer = new SpiceRecognizer(new FoodTermMatcher($this->normalizer), $this->normalizer, new SpiceLexicon());

        $planner = new RecipePlanService(
            new RecipeSafetyFilter(),
            $variants,
            new ProductAllergenAssessor(),
            new FefoAllocator($stockItems, new UnitConverter()),
            $this->normalizer,
            $recognizer,
            new SpiceAdvisor($stockItems, $variants, $recognizer),
        );

        return $planner->plan(
            (new DietaryGuardFactory($this->normalizer))->for($this->household),
            $this->household->getStrictExclusionLabels(),
            $this->household,
            [
                'recipeName' => 'Plat parfumé',
                'summary' => 'Un plat simple.',
                'ingredientsFromInventory' => $ingredients,
                'missingIngredients' => [],
                'substitutions' => [],
                'steps' => ['Faire cuire à feu doux.'],
                'stepDetails' => [],
                'spices' => $spices,
                'stockConsumptionProposal' => [],
            ],
        );
    }

    /** @return array<string, mixed> */
    private function ingredient(string $key, string $label): array
    {
        return ['key' => $key, 'label' => $label, 'quantity' => 5, 'unit' => 'g', 'essential' => true];
    }

    /** @return array<string, mixed> */
    private function spice(string $key, string $label): array
    {
        return [
            'label' => $label, 'key' => $key, 'amount' => 1, 'measure' => 'teaspoon',
            'step' => 1, 'technique' => 'stir_in_off_heat', 'how' => 'Mélanger hors du feu.',
        ];
    }
}
