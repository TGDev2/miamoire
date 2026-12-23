<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Product;
use App\Entity\StockItem;
use App\Enum\ProductSource;
use App\Enum\RecipePlanStatus;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipePlan;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\Safety\DietaryGuard;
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
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : every
 * food named in a typed exclusion is excluded, in the singular and in the
 * plural, and nothing the household did not name is.
 */
class ExclusionEntryRulesTest extends TestCase
{
    private const PROFILE_SCREEN = 'mobile/app/(tabs)/profile.tsx';

    /** Positive witness of the helpers, on entries the guard already tells apart. */
    public function testTheHelpersTellAKnownFoodFromANeutralText(): void
    {
        $this->assertFound('poisson', 'Pavé de saumon');
        $this->assertFound('brocoli', 'Gratin de brocoli');
        $this->assertNothingFound('poisson', 'Cuire les carottes');
        $this->assertNothingFound('brocoli', 'Cuire les carottes');
    }

    // --- What a typed entry excludes -----------------------------------------

    /** @return iterable<string, array{string, string}> */
    public static function foodsFound(): iterable
    {
        // More than a family name: the typed food and the family.
        yield from self::pairs('noix de coco', ['Râper la noix de coco', 'Gâteau aux noisettes']);
        yield from self::pairs('lait de coco', ['Verser le lait de coco', 'Une noix de beurre']);
        yield from self::pairs('noix de muscade', ['Une pincée de noix de muscade']);
        yield from self::pairs('noix de Saint-Jacques', ['Poêler les noix de Saint-Jacques']);

        // An enumeration excludes each of its elements.
        yield from self::pairs('poisson et crustacés', ['Poêler le saumon', 'Crevettes sautées']);
        yield from self::pairs('crustacés, mollusques', ['Anneaux de calamar']);
        yield from self::pairs('arachides / soja', ['Tofu fumé']);
        yield from self::pairs('porc et brocoli', ['Gratin de brocoli', 'Lardons fumés']);
        yield from self::pairs('allergie aux fraises et aux kiwis', ['Couper 1 kiwi']);

        // An empty element, or a lone article, is ignored.
        yield from self::pairs('kiwi,', ['Couper 1 kiwi']);
        yield from self::pairs('kiwi et les', ['Couper 1 kiwi']);

        // Every family named by one element is active.
        yield from self::pairs('fruits de mer', ['Moules marinières', 'Crevettes sautées']);
        yield from self::pairs('œufs de poisson', ['Pavé de saumon', 'Une omelette']);

        // A precise name, and an enumeration that names both families.
        yield from self::pairs('viande de porc', ['Lardons fumés']);
        yield from self::pairs('lait de soja', ['Tofu fumé']);
        yield from self::pairs('porc et viande', ['Blanc de poulet']);

        // Introductory words are ignored.
        yield from self::pairs('allergie à la noix de coco', ['Râper la noix de coco']);
        yield from self::pairs('allergie aux fraises', ['Coulis de fraise']);
        yield from self::pairs('allergie aux cacahuètes', ['Sauce satay']);
        yield from self::pairs('sans gluten', ['200 g de semoule']);

        // A free term is found whatever its number.
        yield from self::pairs('fraises', ['Coulis de fraise']);
        yield from self::pairs('petits pois', ['Un petit pois', 'Petits pois carottes']);
        yield from self::pairs('pommes de terre', ['Une pomme de terre']);
        yield from self::pairs('poireaux', ['Fondue de poireau']);
        yield from self::pairs('choux', ['Chou farci']);
        yield from self::pairs('fraise', ['Tarte aux fraises']);

        // A word that ends in « s » in the singular keeps finding itself.
        yield from self::pairs('ananas', ['Ananas rôti']);
        yield from self::pairs('radis', ['Radis au sel']);
        yield from self::pairs('anis', ['Graines d\'anis']);
        yield from self::pairs('pois', ['Purée de pois']);
        yield from self::pairs('maïs', ['Salade de maïs']);

        // Words reserved to their exact form.
        yield from self::pairs('moules', ['Moules marinières']);
        yield from self::pairs('pâtes', ['Pâtes au beurre']);
    }

    #[DataProvider('foodsFound')]
    public function testAFoodNamedByTheEntryIsFound(string $entry, string $text): void
    {
        $this->assertFound($entry, $text);
    }

    /** @return iterable<string, array{string}> */
    public static function separators(): iterable
    {
        yield 'et' => ['kiwi et fraise'];
        yield 'ou' => ['kiwi ou fraise'];
        yield 'comma' => ['kiwi, fraise'];
        yield 'semicolon' => ['kiwi ; fraise'];
        yield 'slash' => ['kiwi / fraise'];
        yield 'plus' => ['kiwi + fraise'];
        yield 'ampersand' => ['kiwi & fraise'];
    }

    #[DataProvider('separators')]
    public function testEverySeparatorSplitsTheEntry(string $entry): void
    {
        $this->assertFound($entry, 'Couper 1 kiwi');
        $this->assertFound($entry, 'Coulis de fraise');
    }

    // --- What a typed entry leaves alone --------------------------------------

    /**
     * The entry, what it must not exclude, then a food it does exclude: a guard
     * that finds nothing at all would otherwise satisfy the counter-example.
     *
     * @return iterable<string, array{string, string, string}>
     */
    public static function foodsLeftAlone(): iterable
    {
        // A family name typed alone keeps its exceptions.
        yield 'lait / lait de coco' => ['lait', 'Verser le lait de coco', 'Une noix de beurre'];
        yield 'fruits a coque / noix de muscade' => ['Fruits à coque', 'Une pincée de noix de muscade', 'Gâteau aux noisettes'];
        yield 'viande / gratin vegetarien' => ['Viande (végétarien)', 'Gratin végétarien', 'Blanc de poulet'];

        // An empty element, or a lone article, excludes nothing by itself.
        yield 'trailing comma' => ['kiwi,', 'Cuire les carottes', 'Couper 1 kiwi'];
        yield 'lone article' => ['kiwi et les', 'Cuire les carottes', 'Couper 1 kiwi'];

        // A precise name does not reach a family it does not aim at.
        yield 'viande de porc / poulet' => ['viande de porc', 'Blanc de poulet', 'Lardons fumés'];
        yield 'lait de soja / beurre' => ['lait de soja', 'Une noix de beurre', 'Tofu fumé'];

        // « sans X » typed as an entry still accepts the food made without X.
        yield 'sans gluten / pain sans gluten' => ['sans gluten', 'pain sans gluten', '200 g de semoule'];
        yield 'sans lactose / lait sans lactose' => ['sans lactose', 'Lait sans lactose', 'Une noix de beurre'];

        // The singular opens no false positive.
        yield 'fraises / sans fraise' => ['fraises', 'Tarte sans fraise', 'Coulis de fraise'];
        yield 'fraises / sans fraises' => ['fraises', 'Tarte sans fraises', 'Coulis de fraise'];
        yield 'fraises / ail des ours' => ['fraises', 'Ail des ours', 'Coulis de fraise'];

        // Words reserved to their exact form are not put in the singular.
        yield 'moules / moule a gateau' => ['moules', 'Beurrer le moule à gâteau', 'Moules marinières'];
        yield 'pates / pate en croute' => ['pâtes', 'Un pâté en croûte', 'Pâtes au beurre'];
    }

    #[DataProvider('foodsLeftAlone')]
    public function testAFoodTheEntryDoesNotNameIsLeftAlone(string $entry, string $leftAlone, string $found): void
    {
        $this->assertNothingFound($entry, $leftAlone);
        $this->assertFound($entry, $found);
    }

    // --- The labels of the active exclusions ----------------------------------

    /** @return iterable<string, array{string}> */
    public static function familyLabels(): iterable
    {
        yield 'lait et produits laitiers' => ['Lait et produits laitiers'];
        yield 'viande (vegetarien)' => ['Viande (végétarien)'];
    }

    #[DataProvider('familyLabels')]
    public function testAFamilyLabelIsListedOnce(string $label): void
    {
        self::assertSame([$label], $this->guard($label)->exclusions());
    }

    public function testTheFamilyAndTheTypedFoodAreBothListed(): void
    {
        $exclusions = $this->guard('noix de coco')->exclusions();

        self::assertContains('Fruits à coque', $exclusions);
        self::assertContains('noix de coco', $exclusions, 'The typed food is missing from the active exclusions.');
        self::assertSame(array_unique($exclusions), $exclusions, 'A label is listed twice.');
    }

    // --- The check against the product sheets ---------------------------------

    /** Positive witness of the plan fixture: one family, already understood today. */
    public function testThePlanFixtureDeclaresFish(): void
    {
        $plan = $this->planForAFishProduct(['poisson']);

        self::assertSame(['Poisson'], $plan->checkedExclusions);
        self::assertSame(RecipePlanStatus::Incompatible, $plan->status);
    }

    public function testEveryFamilyOfAStrictLabelIsCheckedAgainstTheProductSheets(): void
    {
        $plan = $this->planForAFishProduct(['poisson et crustacés']);

        self::assertContains('Crustacés', $plan->checkedExclusions);
        self::assertContains('Poisson', $plan->checkedExclusions, 'The second family of the label is not checked.');
        self::assertSame(RecipePlanStatus::Incompatible, $plan->status);
    }

    // --- The help text of the profile screen ----------------------------------

    public function testTheHelpTextSaysHowAFreeTermIsSearched(): void
    {
        $field = $this->otherExclusionField();

        // Positive witness: this is the field that edits the typed exclusion.
        self::assertStringContainsString('onChangeText={setExclusion}', $field);

        self::assertStringContainsString(
            'Un terme libre est cherché au singulier comme au pluriel, sans synonyme, en allergie stricte par défaut. Ajustez son type ensuite.',
            $field,
            'The help text does not say that a free term is searched in the singular and in the plural.',
        );
    }

    // --- Helpers --------------------------------------------------------------

    /**
     * @param list<string> $texts
     *
     * @return iterable<string, array{string, string}>
     */
    private static function pairs(string $entry, array $texts): iterable
    {
        foreach ($texts as $text) {
            yield sprintf('%s / %s', $entry, $text) => [$entry, $text];
        }
    }

    private function guard(string $entry): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), [$entry]);
    }

    private function assertFound(string $entry, string $text): void
    {
        self::assertNotNull(
            $this->guard($entry)->inspect($text, 'étape'),
            sprintf('Excluded food not found: « %s » is accepted despite the entry « %s ».', $text, $entry),
        );
    }

    private function assertNothingFound(string $entry, string $text): void
    {
        self::assertNull(
            $this->guard($entry)->inspect($text, 'étape'),
            sprintf('Food wrongly excluded: « %s » is rejected by the entry « %s ».', $text, $entry),
        );
    }

    /**
     * The plan of a recipe whose only food is a stocked product that declares
     * `en:fish` and nothing else. The guard is empty: only the product sheet speaks.
     *
     * @param list<string> $strictLabels
     */
    private function planForAFishProduct(array $strictLabels): RecipePlan
    {
        $household = new Household('Foyer de test');
        $normalizer = new TextNormalizer();

        $product = new Product('Terrine du marché', 'terrine', ProductSource::OpenFoodFacts);
        $product->setAllergensTags(['en:fish']);

        $identity = VariantIdentity::of('terrine', Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($household, 'terrine', $identity, $identity->slugBase());
        $variant->setProduct($product);

        $variants = $this->createStub(HouseholdProductVariantRepository::class);
        $variants->method('findOneBySlug')->willReturnCallback(
            static fn (Household $owner, string $slug): ?HouseholdProductVariant => 'terrine' === $slug ? $variant : null,
        );

        $stockItems = $this->createStub(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturn([
            new StockItem($household, $variant, 500, Unit::Gram, StorageLocation::Pantry),
        ]);

        $spices = new SpiceRecognizer(new FoodTermMatcher($normalizer), $normalizer, new SpiceLexicon());

        $planner = new RecipePlanService(
            new RecipeSafetyFilter(),
            $variants,
            new ProductAllergenAssessor(),
            new FefoAllocator($stockItems, new UnitConverter()),
            $normalizer,
            $spices,
            new SpiceAdvisor($stockItems, $variants, $spices),
        );

        return $planner->plan(new DietaryGuard($normalizer, []), $strictLabels, $household, [
            'recipeName' => 'Terrine en tranches',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 5,
            'summary' => 'Une entrée simple.',
            'includesSideDish' => false,
            'ingredientsFromInventory' => [
                ['key' => 'terrine', 'label' => 'Terrine', 'quantity' => 200, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Couper la terrine en tranches.'],
            'stockConsumptionProposal' => [
                ['key' => 'terrine', 'label' => 'Terrine', 'quantity' => 200, 'unit' => 'g'],
            ],
        ]);
    }

    /** The source of the « Ajouter une autre exclusion » field, on a single line. */
    private function otherExclusionField(): string
    {
        $source = (string) file_get_contents(\dirname(__DIR__, 3).'/'.self::PROFILE_SCREEN);
        $source = (string) preg_replace('/\s+/', ' ', $source);

        foreach (\array_slice(explode('<Field ', $source), 1) as $chunk) {
            $field = strstr($chunk, '/>', true);

            if (false !== $field && str_contains($field, 'Ajouter une autre exclusion')) {
                return $field;
            }
        }

        self::fail('Field « Ajouter une autre exclusion » not found in '.self::PROFILE_SCREEN);
    }
}
