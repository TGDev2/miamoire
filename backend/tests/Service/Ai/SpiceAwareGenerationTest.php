<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Enum\SpiceLevel;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Http\ApiPresenter;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Repository\StockMovementRepository;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorInterface;
use App\Service\Ai\Import\RecipeImportService;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Inventory\InventoryDeadlineBucket;
use App\Service\Inventory\InventoryLine;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Spices used better, not more: the shelf sent to the model, the spice rules of
 * every prompt, the spice keys checked by code, and the advice of a recipe plan.
 *
 * No database and no network. Services are built from their constructor types
 * with doubles: the household's stock is read through the existing
 * `StockItemRepository` methods (`findAvailable`, `findAvailableForUpdate`,
 * `findAvailableByVariant`: only non-empty lots, as the database does) and
 * `HouseholdProductVariantRepository` (`findOneBySlug`, `findByIngredientKey`,
 * `findBy`, `findAll`). The generator is a double that records what it receives.
 *
 * Expected shapes:
 *
 * - `StockMovementRepository::findLastRecipeUseByVariant(Household $household,
 *   \DateTimeImmutable $since): array<string, \DateTimeImmutable>` — for each
 *   variant id (`(string) $variant->getId()`), the date of its latest
 *   consumption by a recipe confirmation since `$since`, in one query for the
 *   household. The double here honours `$since`, as the query does; the query
 *   itself is proven against PostgreSQL by
 *   `App\Tests\Integration\SpiceLastRecipeUseTest`.
 * - `RecipeSuggestionService::requestForStock(array $inventory, RecipeRequest
 *   $request, array $spiceShelf = [])`, the shelf as lines `{key, ingredient,
 *   level, lastUsedDaysAgo}`.
 * - `App\Service\Food\SpiceAdvisor`, and `ApiPresenter::recipePlan()` serving
 *   `spiceAdvice`.
 */
class SpiceAwareGenerationTest extends TestCase
{
    private const ADVISOR = 'App\\Service\\Food\\SpiceAdvisor';
    private const LAST_USE = 'findLastRecipeUseByVariant';

    private const DATA_START = '===== DONNÉES =====';
    private const DATA_END = '===== FORMAT DE RÉPONSE =====';

    private Household $household;

    /** @var array<string, HouseholdProductVariant> by slug */
    private array $variants = [];

    /** @var list<StockItem> */
    private array $lots = [];

    /** @var array<string, \DateTimeImmutable> by variant id */
    private array $recipeUses = [];

    /** @var list<array{system: string, user: string}> */
    private array $sent = [];

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
    }

    // --- The shelf sent to the model ---------------------------------------------

    public function testTheGenerationPayloadCarriesTheShelfWithLevelAndLastUse(): void
    {
        $this->requireLastUseQuery();
        $this->pantry();

        $payload = $this->sentPayload();

        self::assertArrayHasKey('spiceShelf', $payload, 'The payload sent to the model must carry `spiceShelf`.');
        $shelf = self::byKey($payload['spiceShelf']);

        self::assertEqualsCanonicalizing(
            ['cumin-moulu', 'paprika', 'curcuma'],
            array_keys($shelf),
            'One shelf entry per non-empty spice variant of the household, and nothing else.',
        );

        foreach ($shelf as $key => $entry) {
            self::assertEqualsCanonicalizing(
                ['key', 'ingredient', 'level', 'lastUsedDaysAgo'],
                array_keys($entry),
                sprintf('Shelf entry « %s » must be {key, ingredient, level, lastUsedDaysAgo}.', $key),
            );
            self::assertSame($this->variants[$key]->getCulinaryLabel(), $entry['ingredient']);
        }

        self::assertSame(SpiceLevel::Half->label(), $shelf['cumin-moulu']['level'], '`level` is the French label of the level.');
        self::assertSame(SpiceLevel::Full->label(), $shelf['paprika']['level']);
        self::assertSame(SpiceLevel::AlmostEmpty->label(), $shelf['curcuma']['level']);

        self::assertIsInt($shelf['cumin-moulu']['lastUsedDaysAgo'], 'Cumin was used by a recipe 10 days ago.');
        self::assertEqualsWithDelta(10, $shelf['cumin-moulu']['lastUsedDaysAgo'], 1);
        self::assertNull($shelf['paprika']['lastUsedDaysAgo'], 'Never used by a recipe: null.');
        self::assertNull($shelf['curcuma']['lastUsedDaysAgo'], 'Last used 200 days ago, outside the 180 days: null.');
    }

    public function testShelfSpicesAreNoLongerInTheInventory(): void
    {
        $this->pantry();

        $payload = $this->sentPayload();

        self::assertArrayHasKey('spiceShelf', $payload, 'The payload sent to the model must carry `spiceShelf`.');
        $inventory = array_keys(self::byKey($payload['inventory']));

        foreach (['cumin-moulu', 'paprika', 'curcuma'] as $spice) {
            self::assertNotContains($spice, $inventory, sprintf('« %s » is on the shelf: it must not also be in `inventory`.', $spice));
        }
        self::assertContains('riz-basmati', $inventory, 'An ordinary food stays in `inventory`.');
    }

    public function testAnExcludedSpiceIsNeitherOnTheShelfNorInTheInventory(): void
    {
        $this->pantry();
        $this->stock('Curry', 'curry', 40.0, 40.0);
        $this->household->setDietaryExclusions([['label' => 'Moutarde', 'severity' => 'allergy']]);

        $payload = $this->sentPayload();

        self::assertArrayHasKey('spiceShelf', $payload, 'The payload sent to the model must carry `spiceShelf`.');
        $shelf = array_keys(self::byKey($payload['spiceShelf']));
        self::assertContains('cumin-moulu', $shelf, 'A spice that is not excluded stays on the shelf.');
        self::assertNotContains('curry', $shelf, 'Curry may hold mustard, excluded by the household.');
        self::assertNotContains('curry', array_keys(self::byKey($payload['inventory'])));
    }

    public function testRequestForStockTakesTheShelfAsAnOptionalThirdArgument(): void
    {
        $method = new \ReflectionMethod(RecipeSuggestionService::class, 'requestForStock');

        self::assertSame(2, $method->getNumberOfRequiredParameters(), 'requestForStock() must still be callable with two arguments.');
        self::assertGreaterThanOrEqual(3, $method->getNumberOfParameters(), 'requestForStock() must take the shelf as a third, optional parameter.');
    }

    public function testRequestForStockWithAShelfSendsIt(): void
    {
        $shelf = self::sampleShelf();

        $request = $this->recipes()->requestForStock([self::rice()], new RecipeRequest(), $shelf);
        $payload = json_decode($request['userPayload'], true, 512, \JSON_THROW_ON_ERROR);

        self::assertIsArray($payload);
        self::assertArrayHasKey('spiceShelf', $payload, 'With a shelf given, the payload must carry `spiceShelf`.');
        self::assertEquals(self::byKey($shelf), self::byKey($payload['spiceShelf']));
    }

    // --- The spice rules of the system prompt ------------------------------------

    /** @return iterable<string, array{string}> */
    public static function spiceRules(): iterable
    {
        foreach (array_keys(self::rules()) as $rule) {
            yield $rule => [$rule];
        }
    }

    #[DataProvider('spiceRules')]
    public function testTheSystemPromptStatesTheSpiceRule(string $rule): void
    {
        $request = $this->recipes()->requestForStock([self::rice()], new RecipeRequest(), self::sampleShelf());

        self::assertTrue(
            self::rules()[$rule](self::flat($request['systemPrompt'])),
            sprintf('The system prompt must ask: %s.', $rule),
        );
    }

    // --- The prompts that leave the app ------------------------------------------

    public function testTheManualPromptCarriesTheSameShelfAndTheSameSpiceRules(): void
    {
        $this->pantry();
        $sent = $this->sentPayload();
        self::assertArrayHasKey('spiceShelf', $sent, 'The payload sent to the model must carry `spiceShelf`.');

        $prompt = $this->recipes()->manualPrompt($this->household, new RecipeRequest());
        $data = self::dataBlock($prompt);

        self::assertArrayHasKey('spiceShelf', $data, 'manualPrompt() must carry `spiceShelf` in its data.');
        self::assertEquals(self::byKey($sent['spiceShelf']), self::byKey($data['spiceShelf']), 'The same shelf as the generation.');
        self::assertEveryRule($prompt, 'manualPrompt()');
    }

    public function testTheModificationPromptCarriesTheSameShelfAndTheSameSpiceRules(): void
    {
        $this->pantry();
        $sent = $this->sentPayload();
        self::assertArrayHasKey('spiceShelf', $sent, 'The payload sent to the model must carry `spiceShelf`.');

        $prompt = $this->recipes()->modificationPrompt($this->household, self::savedRecipe());
        $data = self::dataBlock($prompt);

        self::assertArrayHasKey('spiceShelf', $data, 'modificationPrompt() must carry `spiceShelf` in its data.');
        self::assertEquals(self::byKey($sent['spiceShelf']), self::byKey($data['spiceShelf']), 'The same shelf as the generation.');
        self::assertEveryRule($prompt, 'modificationPrompt()');
    }

    // --- Spice keys checked by code ----------------------------------------------

    public function testAtGenerationASpiceKeyMustBeOnTheShelfOrARecognizedSpiceOfTheInventory(): void
    {
        $payload = [
            'inventory' => [
                ['key' => 'riz-basmati', 'ingredient' => 'Riz basmati', 'quantity' => 500.0, 'unit' => 'g', 'deadlines' => []],
                ['key' => 'cumin-moulu', 'ingredient' => 'Cumin moulu', 'quantity' => 40.0, 'unit' => 'g', 'deadlines' => []],
            ],
            'spiceShelf' => [
                ['key' => 'paprika-fume', 'ingredient' => 'Paprika fumé', 'level' => 'Moitié', 'lastUsedDaysAgo' => null],
            ],
        ];

        $recipe = self::modelRecipe([
            self::spice('Paprika fumé', 'paprika-fume'),
            self::spice('Cumin moulu', 'cumin-moulu'),
            self::spice('Cumin', 'riz-basmati'),
            self::spice('Curcuma', 'curcuma'),
        ]);

        $served = RecipeSuggestionService::structureModelRecipe($recipe, $payload);

        self::assertSame(
            ['paprika-fume', 'cumin-moulu', '', ''],
            array_column($served['spices'], 'key'),
            'A shelf key and a recognized spice of the inventory are kept; an ordinary food key and an absent key become "".',
        );
    }

    public function testSuggestKeepsAShelfKeyAndResetsAnOrdinaryFoodKey(): void
    {
        $this->pantry();

        $result = $this->recipes()->suggest($this->household, new RecipeRequest());

        self::assertNotEmpty($result['recipes'], 'The replayed recipe must be shown.');
        self::assertSame(
            ['cumin-moulu', '', ''],
            array_column($result['recipes'][0]['spices'], 'key'),
            'At generation, only a shelf key (or a recognized spice of the inventory) is kept.',
        );
    }

    public function testAtImportASpiceKeyMustBeOnTheShelfOrARecognizedSpiceOfTheInventory(): void
    {
        $this->pantry();

        $read = $this->importer()->read($this->household, self::importText([
            self::spice('Cumin moulu', 'cumin-moulu'),
            self::spice('Cumin', 'riz-basmati'),
            self::spice('Curcuma', 'curcuma-bio'),
        ]));

        self::assertCount(1, $read['recipes'], 'The pasted recipe must be read.');
        self::assertSame(
            ['cumin-moulu', '', ''],
            array_column($read['recipes'][0]['recipe']['spices'], 'key'),
            'At import, an ordinary food key and an absent key become "".',
        );
    }

    // --- The spice advice of a recipe plan ---------------------------------------

    public function testThePlanGivesAnAdviceForEachSpiceOfTheRecipe(): void
    {
        $advice = $this->spiceAdvice();

        self::assertEqualsCanonicalizing(
            ['Cumin moulu', 'Paprika fumé', 'Curcuma', 'Cannelle moulue'],
            array_column($advice, 'label'),
            'One advice per spice of the recipe.',
        );

        foreach ($advice as $entry) {
            foreach (['label', 'key', 'inStock', 'level', 'pairsWith', 'substitute'] as $field) {
                self::assertArrayHasKey($field, $entry, sprintf('Advice « %s » must carry `%s`.', $entry['label'] ?? '?', $field));
            }
            self::assertIsArray($entry['pairsWith']);
        }
    }

    public function testASpiceInStockHasItsLevelAndNoSubstitute(): void
    {
        $cumin = self::advised($this->spiceAdvice(), 'Cumin moulu');

        self::assertSame('cumin-moulu', $cumin['key']);
        self::assertTrue($cumin['inStock']);
        self::assertContains($cumin['level'], [SpiceLevel::Half->value, SpiceLevel::Half->label()]);
        self::assertNull($cumin['substitute'], 'A spice in stock gets no substitute.');
    }

    public function testAnEmptySpiceGetsTheFirstSubstituteOfTheLexiconInStock(): void
    {
        $paprika = self::advised($this->spiceAdvice(), 'Paprika fumé');

        // paprika-fume → paprika, piment-espelette, … : both in stock, the first wins.
        self::assertSubstitute('paprika', SpiceLevel::Full, $paprika['substitute']);
    }

    public function testAMissingSpiceSkipsAnExcludedSubstitute(): void
    {
        $curcuma = self::advised($this->spiceAdvice(), 'Curcuma');

        self::assertFalse($curcuma['inStock']);
        // curcuma → curry (excluded with mustard), safran, colombo.
        self::assertSubstitute('safran', SpiceLevel::Full, $curcuma['substitute']);
    }

    public function testAMissingSpiceSkipsAnEmptySubstitute(): void
    {
        $cinnamon = self::advised($this->spiceAdvice(), 'Cannelle moulue');

        self::assertFalse($cinnamon['inStock']);
        // cannelle → cannelle-en-baton (empty pot), quatre-epices (none), muscade.
        self::assertSubstitute('noix-de-muscade', SpiceLevel::Full, $cinnamon['substitute']);
    }

    public function testOpeningARecipeOrItsPlanCannotCallTheModel(): void
    {
        self::assertTrue(class_exists(self::ADVISOR), sprintf('%s does not exist yet.', self::ADVISOR));

        foreach ([RecipePlanService::class, self::ADVISOR, ApiPresenter::class] as $class) {
            $constructor = (new \ReflectionClass($class))->getConstructor();

            foreach (null !== $constructor ? $constructor->getParameters() : [] as $parameter) {
                $type = $parameter->getType();
                $names = $type instanceof \ReflectionNamedType
                    ? [$type->getName()]
                    : array_map(static fn (\ReflectionNamedType $t): string => $t->getName(), $type instanceof \ReflectionUnionType || $type instanceof \ReflectionIntersectionType ? $type->getTypes() : []);

                foreach ([RecipeGeneratorInterface::class, RecipeGeneratorFactory::class] as $forbidden) {
                    self::assertNotContains($forbidden, $names, sprintf('%s must not depend on %s ($%s).', $class, $forbidden, $parameter->getName()));
                }
            }
        }
    }

    // --- Witnesses of the test tooling, on what the repository holds today -------

    public function testTheGeneratorDoubleReceivesTodaysPayload(): void
    {
        $this->pantry();

        $payload = $this->sentPayload();

        self::assertCount(1, $this->sent);
        self::assertContains('riz-basmati', array_keys(self::byKey($payload['inventory'])));
    }

    public function testTheDataBlockReaderReadsTodaysExportPrompts(): void
    {
        $this->pantry();

        foreach ([
            $this->recipes()->manualPrompt($this->household, new RecipeRequest()),
            $this->recipes()->modificationPrompt($this->household, self::savedRecipe()),
        ] as $prompt) {
            self::assertContains('riz-basmati', array_keys(self::byKey(self::dataBlock($prompt)['inventory'])));
        }
    }

    public function testTheImporterDoubleReadsTodaysBlock(): void
    {
        $this->pantry();

        $read = $this->importer()->read($this->household, self::importText([self::spice('Cumin moulu', 'cumin-moulu')]));

        self::assertCount(1, $read['recipes']);
        self::assertSame(['cumin-moulu'], array_column($read['recipes'][0]['recipe']['spices'], 'key'));
    }

    public function testThePlanAndPresenterDoublesWorkToday(): void
    {
        $this->spiceRack();

        $served = $this->servedPlan();

        self::assertArrayHasKey('status', $served);
        self::assertArrayHasKey('lines', $served);
    }

    public function testTheHouseholdGuardAlreadyExcludesCurryWithMustard(): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), ['Moutarde']);

        self::assertNotNull($guard->inspect('Curry', 'stock'));
        self::assertNull($guard->inspect('Safran', 'stock'));
    }

    public function testTheNearnessHelperFindsAnExistingRule(): void
    {
        $request = $this->recipes()->requestForStock([self::rice()], new RecipeRequest());
        $prompt = self::flat($request['systemPrompt']);

        self::assertTrue(self::near($prompt, '/`expiresSoon`/u', '/urgente/u'));
        self::assertFalse(self::near($prompt, '/`expiresSoon`/u', '/zzz-absent-zzz/u'));
    }

    // --- Rules ---------------------------------------------------------------------

    /** @return array<string, \Closure(string): bool> */
    private static function rules(): array
    {
        $negation = '(jamais|aucune?s?|interdit\w*|proscri\w*|bannis?|pas de|n[\'’]\w+ (jamais|pas)|ni)';

        return [
            'use the spices of `spiceShelf`, paired with the ingredients' => static fn (string $p): bool => 1 === preg_match('/spiceShelf/u', $p)
                && self::near($p, '/\b(associ\w*|accord\w*|mari\w+)/iu', '/ingrédients?|aliments?|plats?/iu', 200),
            'vary the spices from one proposal to the next' => static fn (string $p): bool => self::near($p, '/\b(vari\w*|diversifi\w*|altern\w*|différ\w*|chang\w*)/iu', '/épices?/iu', 120),
            'feature a little-used spice (`lastUsedDaysAgo` null or ≥ 30) when the dish suits it, keeping it coherent' => static fn (string $p): bool => self::near($p, '/lastUsedDaysAgo/u', '/\b30\b/u', 250)
                && self::near($p, '/lastUsedDaysAgo/u', '/\bnull\b/u', 250)
                && self::near($p, '/lastUsedDaysAgo/u', '/peu (utilisée?s?|servie?s?)|rarement|oubliée?s?|délaissée?s?|mets? en avant|mettre en avant|valoris\w*|privilégi\w*|favoris\w*/iu', 300)
                && self::near($p, '/lastUsedDaysAgo/u', '/cohéren\w*|s[\'’]y prête|se prête|sans forcer|sans sacrifier/iu', 300),
            'a dose in `amount` + `measure` sized to the number of people' => static fn (string $p): bool => self::near($p, '/\bamount\b/u', '/\bmeasure\b/u', 120)
                && self::near($p, '/\bamount\b/u', '/personnes|convives|\bpeople\b|portions|\bservings\b/iu', 250),
            'never « un peu de » nor « à votre goût »' => static fn (string $p): bool => self::near($p, '/un peu de/iu', '/'.$negation.'/iu', 120)
                && self::near($p, '/à votre goût/iu', '/'.$negation.'/iu', 120),
            '`technique` and `how` in simple words' => static fn (string $p): bool => self::near($p, '/\btechnique\b/u', '/simples?|courants?|sans jargon|clairs?/iu', 200)
                && self::near($p, '/\bhow\b/u', '/simples?|courants?|sans jargon|clairs?/iu', 200),
            '`step` is the step where the spice goes in' => static fn (string $p): bool => self::near($p, '/\bstep\b/u', '/étapes?/iu', 160),
            '`key` is a key of the shelf or ""' => static fn (string $p): bool => self::near($p, '/\bkey\b/u', '/spiceShelf|étagère/iu', 200)
                && self::near($p, '/\bkey\b/u', '/""|chaîne vide|\bvide\b/iu', 200),
            'no spice in `stockConsumptionProposal`' => static fn (string $p): bool => self::near(
                $p,
                '/stockConsumptionProposal/u',
                '/'.$negation.'\b[^.]{0,100}épices?|épices?[^.]{0,100}\b'.$negation.'\b/iu',
                250,
            ),
        ];
    }

    private static function assertEveryRule(string $prompt, string $which): void
    {
        $flat = self::flat($prompt);

        foreach (self::rules() as $rule => $holds) {
            self::assertTrue($holds($flat), sprintf('%s must ask, like the generation: %s.', $which, $rule));
        }
    }

    private static function flat(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $text));
    }

    /** Whether a match of `$anchor` has a match of `$meaning` within `$window` bytes around it. */
    private static function near(string $text, string $anchor, string $meaning, int $window = 160): bool
    {
        if (false === preg_match_all($anchor, $text, $matches, \PREG_OFFSET_CAPTURE)) {
            self::fail(sprintf('Tooling: invalid pattern %s.', $anchor));
        }

        foreach ($matches[0] as [$found, $offset]) {
            $start = max(0, $offset - $window);
            $segment = mb_strcut($text, $start, $offset - $start + strlen($found) + $window, 'UTF-8');
            if (1 === preg_match($meaning, $segment)) {
                return true;
            }
        }

        return false;
    }

    // --- Fixtures --------------------------------------------------------------------

    /**
     * Rice, and three spices: cumin half full, used by a recipe 10 days ago;
     * paprika full, never used; turmeric almost empty, used 200 days ago. A
     * smoked paprika pot is empty.
     */
    private function pantry(): void
    {
        $this->stock('Riz basmati', 'riz-basmati', 1000.0, 1000.0);
        $cumin = $this->stock('Cumin moulu', 'cumin-moulu', 40.0, 20.0);
        $this->stock('Paprika', 'paprika', 40.0, 40.0);
        $curcuma = $this->stock('Curcuma', 'curcuma', 40.0, 5.0);
        $this->stock('Paprika fumé', 'paprika-fume', 40.0, 0.0);

        $this->recipeUses[(string) $cumin->getId()] = new \DateTimeImmutable('-10 days');
        $this->recipeUses[(string) $curcuma->getId()] = new \DateTimeImmutable('-200 days');
    }

    /** The stock of the plan tests; the household excludes mustard. */
    private function spiceRack(): void
    {
        $this->household->setDietaryExclusions([['label' => 'Moutarde', 'severity' => 'allergy']]);

        $this->stock('Poulet', 'poulet', 1000.0, 1000.0);
        $this->stock('Cumin moulu', 'cumin-moulu', 40.0, 20.0);
        $this->stock('Paprika fumé', 'paprika-fume', 40.0, 0.0);
        $this->stock('Paprika', 'paprika', 40.0, 40.0);
        $this->stock('Piment d\'Espelette', 'piment-espelette', 40.0, 40.0);
        $this->stock('Curry', 'curry', 40.0, 40.0);
        $this->stock('Safran', 'safran', 1.0, 1.0);
        $this->stock('Cannelle en bâton', 'cannelle-en-baton', 40.0, 0.0);
        $this->stock('Noix de muscade', 'noix-de-muscade', 40.0, 40.0);
    }

    private function stock(string $name, string $slug, float $initial, float $remaining): HouseholdProductVariant
    {
        $identity = VariantIdentity::of($slug, Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($this->household, $name, $identity, $slug);
        $lot = new StockItem($this->household, $variant, $initial, Unit::Gram, StorageLocation::Pantry);
        $lot->setRemainingQuantity($remaining);

        $this->variants[$slug] = $variant;
        $this->lots[] = $lot;

        return $variant;
    }

    private function requireLastUseQuery(): void
    {
        self::assertTrue(
            method_exists(StockMovementRepository::class, self::LAST_USE),
            sprintf('StockMovementRepository::%s() does not exist yet: the latest recipe use of each variant, over 180 days.', self::LAST_USE),
        );
    }

    /** @return list<array{key: string, ingredient: string, level: string, lastUsedDaysAgo: ?int}> */
    private static function sampleShelf(): array
    {
        return [
            ['key' => 'cumin-moulu', 'ingredient' => 'Cumin moulu', 'level' => 'Moitié', 'lastUsedDaysAgo' => 12],
            ['key' => 'paprika', 'ingredient' => 'Paprika', 'level' => 'Plein', 'lastUsedDaysAgo' => null],
        ];
    }

    private static function rice(): InventoryLine
    {
        return new InventoryLine(
            key: 'riz-basmati',
            variantId: 'test-riz',
            label: 'Riz basmati',
            name: 'Riz basmati',
            quantity: 1000.0,
            unit: Unit::Gram,
            expiresSoon: false,
            alreadyOpened: false,
            earliestExpiration: null,
            expirationIsEstimated: false,
            quantityIsEstimated: false,
            category: null,
            locations: [],
            lotCount: 1,
            buckets: [new InventoryDeadlineBucket(1000.0, null, false, false, false)],
        );
    }

    /** @return array<string, mixed> */
    private static function spice(string $label, string $key): array
    {
        return [
            'label' => $label,
            'key' => $key,
            'amount' => 1,
            'measure' => 'teaspoon',
            'step' => 1,
            'technique' => 'bloom_in_fat',
            'how' => 'Le faire chauffer 30 secondes dans l\'huile.',
        ];
    }

    /**
     * A recipe as the model writes it (steps as objects).
     *
     * @param list<array<string, mixed>> $spices
     *
     * @return array<string, mixed>
     */
    private static function modelRecipe(array $spices): array
    {
        return [
            'recipeName' => 'Riz pilaf épicé',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 25,
            'summary' => 'Un riz parfumé.',
            'ingredientsFromInventory' => [
                ['key' => 'riz-basmati', 'label' => 'Riz basmati', 'quantity' => 150, 'unit' => 'g', 'essential' => true, 'assumedCut' => 'none'],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => [
                ['text' => 'Faire revenir le riz 2 minutes dans l\'huile.', 'minutes' => 2, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
                ['text' => 'Couvrir d\'eau et cuire 12 minutes à couvert.', 'minutes' => 12, 'attention' => 'passive', 'after' => [1], 'equipment' => 'none', 'ovenTemperature' => 0],
            ],
            'stockConsumptionProposal' => [
                ['key' => 'riz-basmati', 'label' => 'Riz basmati', 'quantity' => 150, 'unit' => 'g'],
            ],
            'includesSideDish' => false,
            'utensils' => ['Casserole'],
            'foodGroups' => [['group' => 'starch', 'ingredient' => 'Riz basmati']],
            'spices' => $spices,
        ];
    }

    /** @return array<string, mixed> a normalized recipe, as saved */
    private static function savedRecipe(): array
    {
        $recipe = self::modelRecipe([self::spice('Cumin moulu', 'cumin-moulu')]);
        $recipe['steps'] = array_column($recipe['steps'], 'text');
        unset($recipe['foodGroups']);

        return $recipe;
    }

    /** @param list<array<string, mixed>> $spices */
    private static function importText(array $spices): string
    {
        $recipe = self::modelRecipe($spices);
        unset($recipe['foodGroups']);
        $recipe['ingredientsFromInventory'][0] = array_diff_key($recipe['ingredientsFromInventory'][0], ['assumedCut' => true]);

        return "Voici la recette.\n\n```json\n"
            .json_encode($recipe, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE | \JSON_UNESCAPED_SLASHES)
            ."\n```\n";
    }

    // --- Services and doubles ----------------------------------------------------------

    private function recipes(): RecipeSuggestionService
    {
        $service = $this->build(RecipeSuggestionService::class, $this->doubles());
        self::assertInstanceOf(RecipeSuggestionService::class, $service);

        return $service;
    }

    private function importer(): RecipeImportService
    {
        $service = $this->build(RecipeImportService::class, $this->doubles());
        self::assertInstanceOf(RecipeImportService::class, $service);

        return $service;
    }

    /**
     * The payload the generator received from `suggest()`, decoded.
     *
     * @return array<string, mixed>
     */
    private function sentPayload(): array
    {
        $this->recipes()->suggest($this->household, new RecipeRequest());

        self::assertNotEmpty($this->sent, 'suggest() must call the generator.');
        $payload = json_decode(end($this->sent)['user'], true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);

        return $payload;
    }

    /** @return array<string, mixed> the served plan of a recipe with four spices */
    private function servedPlan(): array
    {
        $recipe = self::modelRecipe([
            self::spice('Cumin moulu', 'cumin-moulu'),
            self::spice('Paprika fumé', 'paprika-fume'),
            self::spice('Curcuma', ''),
            self::spice('Cannelle moulue', ''),
        ]);
        $recipe['schemaVersion'] = 2;
        $recipe['steps'] = array_column($recipe['steps'], 'text');
        $recipe['stepDetails'] = [];
        unset($recipe['foodGroups']);
        $recipe['ingredientsFromInventory'] = [['key' => 'poulet', 'label' => 'Poulet', 'quantity' => 300, 'unit' => 'g', 'essential' => true]];
        $recipe['stockConsumptionProposal'] = [['key' => 'poulet', 'label' => 'Poulet', 'quantity' => 300, 'unit' => 'g']];

        $planner = $this->build(RecipePlanService::class, $this->doubles());
        self::assertInstanceOf(RecipePlanService::class, $planner);
        $plan = $planner->plan(
            new DietaryGuard(new TextNormalizer(), $this->household->getDietaryExclusionLabels()),
            $this->household->getStrictExclusionLabels(),
            $this->household,
            $recipe,
        );

        $presenter = $this->build(ApiPresenter::class, $this->doubles());
        self::assertInstanceOf(ApiPresenter::class, $presenter);

        return $presenter->recipePlan($plan);
    }

    /** @return list<array<string, mixed>> */
    private function spiceAdvice(): array
    {
        $this->spiceRack();
        $served = $this->servedPlan();

        self::assertArrayHasKey('spiceAdvice', $served, 'The served plan must carry `spiceAdvice`.');
        self::assertIsArray($served['spiceAdvice']);

        return array_values($served['spiceAdvice']);
    }

    /**
     * @param list<array<string, mixed>> $advice
     *
     * @return array<string, mixed>
     */
    private static function advised(array $advice, string $label): array
    {
        $matching = array_values(array_filter($advice, static fn (array $entry): bool => $label === ($entry['label'] ?? null)));
        self::assertCount(1, $matching, sprintf('One advice for « %s ».', $label));

        return $matching[0];
    }

    private static function assertSubstitute(string $key, SpiceLevel $level, mixed $substitute): void
    {
        self::assertIsArray($substitute, sprintf('A substitute is expected: « %s ».', $key));
        foreach (['key', 'label', 'level'] as $field) {
            self::assertArrayHasKey($field, $substitute, sprintf('A substitute must carry `%s`.', $field));
        }
        self::assertSame($key, $substitute['key']);
        self::assertContains($substitute['level'], [$level->value, $level->label()]);
    }

    /** @return array<class-string, object> */
    private function doubles(): array
    {
        $stockItems = $this->stockItems();

        return [
            StockItemRepository::class => $stockItems,
            HouseholdProductVariantRepository::class => $this->variantRepository(),
            StockMovementRepository::class => $this->movements(),
            FefoAllocator::class => new FefoAllocator($stockItems, new UnitConverter()),
            RecipeGeneratorFactory::class => $this->generators(),
            EntityManagerInterface::class => $this->createStub(EntityManagerInterface::class),
        ];
    }

    private function stockItems(): StockItemRepository
    {
        $available = fn (?HouseholdProductVariant $variant = null): array => array_values(array_filter(
            $this->lots,
            static fn (StockItem $lot): bool => $lot->getRemainingQuantity() > 0 && (null === $variant || $lot->getVariant() === $variant),
        ));

        $repository = $this->createMock(StockItemRepository::class);
        $repository->method('findAvailable')->willReturnCallback(static fn (): array => $available());
        $repository->method('findAvailableForUpdate')->willReturnCallback(static fn (): array => $available());
        $repository->method('findAvailableByVariant')->willReturnCallback(static fn (HouseholdProductVariant $variant): array => $available($variant));

        return $repository;
    }

    private function variantRepository(): HouseholdProductVariantRepository
    {
        $repository = $this->createMock(HouseholdProductVariantRepository::class);
        $repository->method('findOneBySlug')->willReturnCallback(fn (Household $household, string $slug): ?HouseholdProductVariant => $this->variants[$slug] ?? null);
        $repository->method('findByIngredientKey')->willReturnCallback(fn (Household $household, string $key): array => array_values(array_filter(
            $this->variants,
            static fn (HouseholdProductVariant $variant): bool => $variant->getIngredientKey() === $key,
        )));
        $repository->method('findBy')->willReturnCallback(fn (): array => array_values($this->variants));
        $repository->method('findAll')->willReturnCallback(fn (): array => array_values($this->variants));

        return $repository;
    }

    private function movements(): StockMovementRepository
    {
        $repository = $this->createMock(StockMovementRepository::class);

        if (method_exists(StockMovementRepository::class, self::LAST_USE)) {
            // As the query: only the uses since `$since`.
            $repository->method(self::LAST_USE)->willReturnCallback(fn (Household $household, \DateTimeImmutable $since): array => array_filter(
                $this->recipeUses,
                static fn (\DateTimeImmutable $usedAt): bool => $usedAt >= $since,
            ));
        }

        return $repository;
    }

    /** A generator that records what it receives and answers with one recipe. */
    private function generators(): RecipeGeneratorFactory
    {
        $answer = json_encode(['recipes' => [self::modelRecipe([
            self::spice('Cumin moulu', 'cumin-moulu'),
            self::spice('Cumin', 'riz-basmati'),
            self::spice('Curcuma', 'curcuma-bio'),
        ])]], \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE);

        $generator = $this->createMock(RecipeGeneratorInterface::class);
        $generator->method('isConfigured')->willReturn(true);
        $generator->method('label')->willReturn('Replay');
        $generator->method('generate')->willReturnCallback(function (string $system, string $user) use ($answer): string {
            $this->sent[] = ['system' => $system, 'user' => $user];

            return $answer;
        });

        $factory = $this->createMock(RecipeGeneratorFactory::class);
        $factory->method('create')->willReturn($generator);

        return $factory;
    }

    /**
     * Builds a service from its constructor types, without a container; a
     * Doctrine repository that is not given becomes an empty double.
     *
     * @param array<class-string, object> $overrides
     */
    private function build(string $class, array $overrides = []): object
    {
        if (isset($overrides[$class])) {
            return $overrides[$class];
        }

        $reflection = new \ReflectionClass($class);
        $constructor = $reflection->getConstructor();
        if (null === $constructor) {
            return $reflection->newInstance();
        }

        $arguments = [];
        foreach ($constructor->getParameters() as $parameter) {
            $type = $parameter->getType();
            $name = $type instanceof \ReflectionNamedType && !$type->isBuiltin() ? $type->getName() : null;

            if (null !== $name && isset($overrides[$name])) {
                $arguments[] = $overrides[$name];
            } elseif ($parameter->isDefaultValueAvailable()) {
                $arguments[] = $parameter->getDefaultValue();
            } elseif (null !== $name && str_starts_with($name, 'App\\Repository\\')) {
                $arguments[] = $this->createStub($name);
            } elseif (null !== $name && class_exists($name) && (new \ReflectionClass($name))->isInstantiable()) {
                $arguments[] = $this->build($name, $overrides);
            } elseif (null !== $name && (interface_exists($name) || class_exists($name))) {
                $arguments[] = $this->createStub($name);
            } elseif ($type?->allowsNull()) {
                $arguments[] = null;
            } else {
                self::fail(sprintf('Tooling: cannot build %s (parameter $%s).', $class, $parameter->getName()));
            }
        }

        return $reflection->newInstanceArgs($arguments);
    }

    /**
     * The JSON data of an export prompt.
     *
     * @return array<string, mixed>
     */
    private static function dataBlock(string $prompt): array
    {
        $start = strpos($prompt, self::DATA_START);
        $end = strpos($prompt, self::DATA_END);
        self::assertNotFalse($start, 'Tooling: the export prompt has no data section.');
        self::assertNotFalse($end, 'Tooling: the export prompt has no answer-format section.');

        $data = json_decode(trim(substr($prompt, $start + strlen(self::DATA_START), $end - $start - strlen(self::DATA_START))), true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($data);

        return $data;
    }

    /**
     * @param mixed $lines a list of entries with a `key`
     *
     * @return array<string, array<string, mixed>>
     */
    private static function byKey(mixed $lines): array
    {
        self::assertIsArray($lines);
        $byKey = [];
        foreach ($lines as $line) {
            self::assertIsArray($line);
            self::assertArrayHasKey('key', $line);
            $byKey[(string) $line['key']] = $line;
        }
        ksort($byKey);

        return $byKey;
    }
}
