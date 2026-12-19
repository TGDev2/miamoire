<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai;

use App\Service\Ai\ChainCheck\JsonSchemaChecker;
use App\Service\Ai\RecipeNormalizer;
use App\Service\Ai\RecipeSchema;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Recipe format v2: the model writes its steps as objects and adds spices; the
 * API keeps serving `steps` as texts and adds `stepDetails` (aligned, without
 * text) and `spices`. Whatever the model declares is checked by code: a broken
 * structure is dropped, never the recipe, and an excluded food hidden in a step
 * object or a spice is still caught.
 */
class RecipeFormatV2Test extends TestCase
{
    /**
     * Computed with the normalizer of 39c1e9e, before the v2 format existed,
     * for `v1Recipe()`.
     */
    private const V1_FINGERPRINT = 'dd1d2cd6e513b918a8e6ebd0aeb27ccaa0c78de9f3162c5a555c26b209e3172a';

    private const STEP_DETAIL_KEYS = ['minutes', 'attention', 'after', 'equipment', 'ovenTemperature'];

    private RecipeNormalizer $normalizer;

    protected function setUp(): void
    {
        $this->normalizer = new RecipeNormalizer();
    }

    // ---------------------------------------------------------------- schema

    public function testTheSchemaDescribesStepsAsObjectsWithSixRequiredProperties(): void
    {
        $recipe = self::recipeSchema();

        self::assertSame('array', $recipe['properties']['steps']['type'] ?? null);
        $step = $recipe['properties']['steps']['items'] ?? [];
        self::assertSame('object', $step['type'] ?? null, 'steps must be a list of objects in the model schema');

        $six = ['text', 'minutes', 'attention', 'after', 'equipment', 'ovenTemperature'];
        self::assertEqualsCanonicalizing($six, $step['required'] ?? [], 'every step property must be required');
        self::assertEqualsCanonicalizing($six, array_keys($step['properties'] ?? []));
        self::assertFalse($step['additionalProperties'] ?? null);

        $properties = $step['properties'];
        self::assertSame('string', $properties['text']['type'] ?? null);
        self::assertSame('number', $properties['minutes']['type'] ?? null);
        self::assertEqualsCanonicalizing(['active', 'passive'], $properties['attention']['enum'] ?? null);
        self::assertSame('array', $properties['after']['type'] ?? null);
        self::assertSame('integer', $properties['after']['items']['type'] ?? null);
        self::assertEqualsCanonicalizing(['none', 'oven', 'microwave', 'blender'], $properties['equipment']['enum'] ?? null);
        self::assertSame('integer', $properties['ovenTemperature']['type'] ?? null);
    }

    public function testTheSchemaRequiresSpicesWithSevenRequiredProperties(): void
    {
        $recipe = self::recipeSchema();

        self::assertContains('spices', $recipe['required'] ?? [], 'spices must be a required recipe field');
        self::assertSame('array', $recipe['properties']['spices']['type'] ?? null);

        $spice = $recipe['properties']['spices']['items'] ?? [];
        self::assertSame('object', $spice['type'] ?? null);

        $seven = ['label', 'key', 'amount', 'measure', 'step', 'technique', 'how'];
        self::assertEqualsCanonicalizing($seven, $spice['required'] ?? [], 'every spice property must be required');
        self::assertEqualsCanonicalizing($seven, array_keys($spice['properties'] ?? []));
        self::assertFalse($spice['additionalProperties'] ?? null);

        $properties = $spice['properties'];
        self::assertSame('number', $properties['amount']['type'] ?? null);
        self::assertEqualsCanonicalizing(['pinch', 'teaspoon', 'tablespoon'], $properties['measure']['enum'] ?? null);
        self::assertSame('integer', $properties['step']['type'] ?? null);
        self::assertEqualsCanonicalizing(
            ['toast_dry', 'bloom_in_fat', 'simmer_in', 'stir_in_off_heat', 'sprinkle_to_serve', 'rub_or_marinate'],
            $properties['technique']['enum'] ?? null,
        );
    }

    public function testEveryObjectOfTheSchemaForbidsAdditionalProperties(): void
    {
        $objects = self::objectNodes(RecipeSchema::definition(), '$');

        self::assertNotEmpty($objects);
        foreach ($objects as $path => $node) {
            self::assertFalse($node['additionalProperties'] ?? null, sprintf('%s must set additionalProperties: false', $path));
        }
    }

    public function testTheCheckerAcceptsAConformingV2Recipe(): void
    {
        $errors = (new JsonSchemaChecker())->check(['recipes' => [self::modelRecipe()]], RecipeSchema::definition());

        self::assertSame([], $errors, 'a recipe written in the v2 model format must conform to RecipeSchema');
    }

    // ------------------------------------------------------------ normalizer

    public function testTheCurrentSchemaVersionIsTwo(): void
    {
        self::assertSame(2, RecipeNormalizer::CURRENT_SCHEMA_VERSION);
    }

    public function testObjectStepsAreServedAsTextsWithAlignedDetailsAndSpices(): void
    {
        $raw = self::modelRecipe();
        $raw['steps'][0]['text'] = '  Préchauffer le four à 200 °C.  ';
        $raw['steps'][2]['text'] = "Enfourner 20 minutes.\n";

        $recipe = $this->normalizer->normalize($raw);

        self::assertSame(
            ['Préchauffer le four à 200 °C.', 'Couper les courgettes en rondelles.', 'Enfourner 20 minutes.'],
            $recipe['steps'],
            'steps must stay a list of texts, in order, trimmed',
        );

        self::assertArrayHasKey('stepDetails', $recipe, 'the normalized recipe must carry stepDetails');
        self::assertCount(3, $recipe['stepDetails']);
        foreach ($recipe['stepDetails'] as $index => $details) {
            self::assertEqualsCanonicalizing(self::STEP_DETAIL_KEYS, array_keys($details), sprintf('stepDetails[%d] has exactly the five structure keys, no text', $index));
        }

        self::assertEquals(
            ['minutes' => 10, 'attention' => 'passive', 'after' => [], 'equipment' => 'oven', 'ovenTemperature' => 200],
            $recipe['stepDetails'][0],
        );
        self::assertEquals(
            ['minutes' => 8, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
            $recipe['stepDetails'][1],
        );
        self::assertEquals(
            ['minutes' => 20, 'attention' => 'passive', 'after' => [1, 2], 'equipment' => 'oven', 'ovenTemperature' => 200],
            $recipe['stepDetails'][2],
        );

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertEquals([self::cumin()], $recipe['spices']);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function v2Recipes(): iterable
    {
        yield 'model output with structure and spices' => [self::modelRecipe()];

        $broken = self::modelRecipe();
        $broken['steps'][2]['after'] = [3];
        yield 'model output with a broken structure' => [$broken];

        $odd = self::modelRecipe();
        $odd['steps'][1]['ovenTemperature'] = 180;
        $odd['spices'] = [
            self::spice(['amount' => 0.3, 'step' => 7, 'how' => str_repeat('é', 200)]),
            self::spice(['label' => 'Paprika', 'key' => '', 'amount' => 10, 'measure' => 'pinch', 'technique' => 'sprinkle_to_serve']),
        ];
        yield 'model output with values to bring back into bounds' => [$odd];

        yield 'served texts with stepDetails' => [[
            'recipeName' => 'Gratin',
            'steps' => ['Préchauffer le four.', 'Enfourner.'],
            'stepDetails' => [
                ['minutes' => 10, 'attention' => 'passive', 'after' => [], 'equipment' => 'oven', 'ovenTemperature' => 180],
                ['minutes' => 25.5, 'attention' => 'passive', 'after' => [1], 'equipment' => 'oven', 'ovenTemperature' => 180],
            ],
            'spices' => [self::spice(['step' => 2])],
        ]];
    }

    /** @param array<string, mixed> $raw */
    #[DataProvider('v2Recipes')]
    public function testNormalizationIsIdempotentOnTheServedV2Form(array $raw): void
    {
        $served = $this->normalizer->normalize($raw);
        $reopened = $this->normalizer->normalize($served);

        self::assertArrayHasKey('stepDetails', $served, 'the served form must carry stepDetails');
        self::assertArrayHasKey('spices', $served, 'the served form must carry spices');
        self::assertSame($served, $reopened, 'normalize(normalize(x)) must equal normalize(x)');
        self::assertSame($this->normalizer->fingerprint($served), $this->normalizer->fingerprint($reopened));
    }

    public function testARecipeWithoutStructureKeepsTheFingerprintOf39c1e9e(): void
    {
        $withEmptyKeys = self::v1Recipe() + ['stepDetails' => [], 'spices' => []];

        self::assertSame(
            self::V1_FINGERPRINT,
            $this->normalizer->fingerprint($withEmptyKeys),
            'a recipe with stepDetails: [] and spices: [] must hash like the same recipe did before v2',
        );

        $normalized = $this->normalizer->normalize(self::v1Recipe());
        self::assertSame([], $normalized['stepDetails'] ?? null, 'a v1 recipe must be normalized with stepDetails: []');
        self::assertSame([], $normalized['spices'] ?? null, 'a v1 recipe must be normalized with spices: []');
        self::assertSame(self::V1_FINGERPRINT, $this->normalizer->fingerprint($normalized));
    }

    public function testTextStepsWithoutDetailsAreNormalizedAsBeforeWithoutStructure(): void
    {
        $long = str_repeat('é', 1200);

        $recipe = $this->normalizer->normalize([
            'recipeName' => 'Riz',
            'steps' => ['  Cuire le riz.  ', '', '   ', "Servir\n", $long],
        ]);

        // The output of the 39c1e9e normalizer for the same steps.
        self::assertSame(['Cuire le riz.', 'Servir', str_repeat('é', 1000)], $recipe['steps']);
        self::assertSame([], $recipe['stepDetails'] ?? null, 'text steps alone must give stepDetails: []');
        self::assertSame([], $recipe['spices'] ?? null, 'a recipe without spices must give spices: []');
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidStructures(): iterable
    {
        $recipe = self::modelRecipe();
        $recipe['steps'][2]['after'] = [4];
        yield 'after points to a step that does not exist' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][2]['after'] = [3];
        yield 'after points to the step itself' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][0]['after'] = [2];
        $recipe['steps'][1]['after'] = [1];
        yield 'cycle between steps 1 and 2' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][1]['minutes'] = -1;
        yield 'minutes is -1' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][1]['minutes'] = 1441;
        yield 'minutes is 1441' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][0]['minutes'] = 0;
        yield 'passive step with 0 minutes' => [$recipe];

        $recipe = self::modelRecipe();
        $recipe['steps'][0]['ovenTemperature'] = 400;
        yield 'oven at 400 °C' => [$recipe];

        $served = self::servedForm();
        array_pop($served['stepDetails']);
        yield 'stepDetails shorter than steps' => [$served];

        $served = self::servedForm();
        $served['stepDetails'][] = $served['stepDetails'][0];
        yield 'stepDetails longer than steps' => [$served];
    }

    /** @param array<string, mixed> $raw */
    #[DataProvider('invalidStructures')]
    public function testAnInvalidStructureIsDroppedAndTheStepsAreKeptInOrder(array $raw): void
    {
        $recipe = $this->normalizer->normalize($raw);

        self::assertSame(self::stepTexts(), $recipe['steps'], 'every step is kept, in the written order');
        self::assertArrayHasKey('stepDetails', $recipe, 'the normalized recipe must carry stepDetails');
        self::assertSame([], $recipe['stepDetails'], 'an invalid structure must be dropped');
    }

    public function testAnOvenTemperatureOutsideTheOvenIsResetWithoutDroppingTheStructure(): void
    {
        $raw = self::modelRecipe();
        $raw['steps'][1]['ovenTemperature'] = 180;

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('stepDetails', $recipe, 'the normalized recipe must carry stepDetails');
        self::assertCount(3, $recipe['stepDetails'], 'an oven temperature on a non-oven step does not invalidate the structure');
        self::assertEquals(0, $recipe['stepDetails'][1]['ovenTemperature']);
        self::assertEquals(200, $recipe['stepDetails'][0]['ovenTemperature']);
    }

    // ---------------------------------------------------------------- spices

    public function testASpiceWithAnUnknownMeasureOrTechniqueIsDropped(): void
    {
        $raw = self::modelRecipe();
        $raw['spices'] = [
            self::spice(['label' => 'Cumin moulu']),
            self::spice(['label' => 'Muscade', 'key' => '', 'measure' => 'cup']),
            self::spice(['label' => 'Cannelle', 'key' => '', 'technique' => 'deep_fry']),
            self::spice(['label' => 'Curcuma', 'key' => '', 'measure' => 'pinch', 'technique' => 'simmer_in']),
        ];

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertSame(['Cumin moulu', 'Curcuma'], array_column($recipe['spices'], 'label'));
    }

    public function testASpiceAmountIsRoundedToAQuarterAndBounded(): void
    {
        $raw = self::modelRecipe();
        $raw['spices'] = [
            self::spice(['label' => 'A', 'amount' => 0.3]),
            self::spice(['label' => 'B', 'amount' => 0]),
            self::spice(['label' => 'C', 'amount' => 10]),
        ];

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertEquals([0.25, 0.25, 6], array_column($recipe['spices'], 'amount'));
    }

    public function testASpiceStepOutsideTheRecipeStepsIsResetToZero(): void
    {
        $raw = self::modelRecipe();
        $raw['spices'] = [
            self::spice(['label' => 'A', 'step' => 4]),
            self::spice(['label' => 'B', 'step' => -1]),
            self::spice(['label' => 'C', 'step' => 3]),
        ];

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertEquals([0, 0, 3], array_column($recipe['spices'], 'step'));
    }

    public function testASpiceHowIsCutAt160Characters(): void
    {
        $raw = self::modelRecipe();
        $raw['spices'] = [self::spice(['how' => str_repeat('é', 200)])];

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertSame(str_repeat('é', 160), $recipe['spices'][0]['how']);
    }

    public function testARecipeKeepsAtMostFifteenSpices(): void
    {
        $raw = self::modelRecipe();
        $raw['spices'] = array_map(
            static fn (int $index): array => self::spice(['label' => sprintf('Épice %d', $index), 'key' => '']),
            range(1, 20),
        );

        $recipe = $this->normalizer->normalize($raw);

        self::assertArrayHasKey('spices', $recipe, 'the normalized recipe must carry spices');
        self::assertCount(15, $recipe['spices']);
    }

    // ------------------------------------------------- model answer → suggest

    public function testTheModelRecipeIsStructuredBeforeSuggestWithoutTouchingTheOtherFields(): void
    {
        self::assertTrue(
            method_exists(RecipeSuggestionService::class, 'structureModelRecipe'),
            'RecipeSuggestionService must expose the pure public structureModelRecipe(recipe, payload) that suggest() calls',
        );

        $raw = self::modelRecipe();
        $raw['spices'] = [
            self::cumin(),
            self::spice(['label' => 'Paprika fumé', 'key' => 'paprika-fume', 'measure' => 'pinch', 'technique' => 'sprinkle_to_serve']),
        ];

        $payload = [
            'inventory' => [
                ['key' => 'cumin-moulu', 'ingredient' => 'Cumin moulu', 'quantity' => 40.0, 'unit' => 'g', 'deadlines' => []],
                ['key' => 'riz', 'ingredient' => 'Riz', 'quantity' => 500.0, 'unit' => 'g', 'deadlines' => []],
                ['key' => 'courgette', 'ingredient' => 'Courgettes', 'quantity' => 3.0, 'unit' => 'piece', 'deadlines' => []],
            ],
        ];

        $served = RecipeSuggestionService::structureModelRecipe($raw, $payload);

        self::assertSame(self::stepTexts(), $served['steps'], 'suggest() must serve steps as texts');
        self::assertArrayHasKey('stepDetails', $served);
        self::assertCount(3, $served['stepDetails']);
        foreach ($served['stepDetails'] as $details) {
            self::assertEqualsCanonicalizing(self::STEP_DETAIL_KEYS, array_keys($details));
        }

        self::assertSame(['Cumin moulu', 'Paprika fumé'], array_column($served['spices'], 'label'));
        self::assertSame('cumin-moulu', $served['spices'][0]['key'], 'a key sent to the model is kept');
        self::assertSame('', $served['spices'][1]['key'], 'a key absent from the payload is reset to ""');

        foreach ($raw as $field => $value) {
            if (in_array($field, ['steps', 'spices'], true)) {
                continue;
            }

            self::assertArrayHasKey($field, $served);
            self::assertSame($value, $served[$field], sprintf('%s must be kept as the model wrote it', $field));
        }
    }

    // ---------------------------------------------------------------- safety

    public function testAnExcludedFoodOnlyInAStepObjectRejectsTheRecipe(): void
    {
        $recipe = self::modelRecipe();
        $recipe['steps'][1]['text'] = 'Parsemer de cacahuètes concassées.';

        $result = (new RecipeSafetyFilter())->apply([$recipe], self::peanutGuard());

        self::assertSame([], $result['recipes'], 'the text of a step object must be inspected');
        self::assertCount(1, $result['rejected']);
    }

    public function testAnExcludedFoodOnlyInASpiceLabelRejectsTheRecipe(): void
    {
        $recipe = self::modelRecipe();
        $recipe['spices'] = [self::spice(['label' => 'Cacahuètes concassées', 'key' => ''])];

        $result = (new RecipeSafetyFilter())->apply([$recipe], self::peanutGuard());

        self::assertSame([], $result['recipes'], 'spices[].label must be inspected');
        self::assertCount(1, $result['rejected']);
    }

    public function testAnExcludedFoodOnlyInASpiceHowRejectsTheRecipe(): void
    {
        $recipe = self::modelRecipe();
        $recipe['spices'] = [self::spice(['how' => 'Le mélanger avec des cacahuètes concassées.'])];

        $result = (new RecipeSafetyFilter())->apply([$recipe], self::peanutGuard());

        self::assertSame([], $result['recipes'], 'spices[].how must be inspected');
        self::assertCount(1, $result['rejected']);
    }

    public function testAV2RecipeWithoutExcludedFoodPasses(): void
    {
        $result = (new RecipeSafetyFilter())->apply([self::modelRecipe()], self::peanutGuard());

        self::assertCount(1, $result['recipes']);
        self::assertSame([], $result['rejected']);
    }

    // -------------------------------------------------------------- fixtures

    private static function peanutGuard(): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), ['arachide']);
    }

    /** @return list<string> */
    private static function stepTexts(): array
    {
        return ['Préchauffer le four à 200 °C.', 'Couper les courgettes en rondelles.', 'Enfourner 20 minutes.'];
    }

    /**
     * A full recipe in the v2 model format, valid against RecipeSchema.
     *
     * @return array<string, mixed>
     */
    private static function modelRecipe(): array
    {
        [$preheat, $cut, $bake] = self::stepTexts();

        return [
            'recipeName' => 'Courgettes rôties au cumin',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 30,
            'summary' => 'Des courgettes rôties, parfumées au cumin.',
            'ingredientsFromInventory' => [
                ['key' => 'courgette', 'label' => 'Courgettes', 'quantity' => 2, 'unit' => 'piece', 'essential' => true, 'assumedCut' => 'none'],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => [
                ['text' => $preheat, 'minutes' => 10, 'attention' => 'passive', 'after' => [], 'equipment' => 'oven', 'ovenTemperature' => 200],
                ['text' => $cut, 'minutes' => 8, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
                ['text' => $bake, 'minutes' => 20, 'attention' => 'passive', 'after' => [1, 2], 'equipment' => 'oven', 'ovenTemperature' => 200],
            ],
            'stockConsumptionProposal' => [
                ['key' => 'courgette', 'label' => 'Courgettes', 'quantity' => 2, 'unit' => 'piece'],
            ],
            'includesSideDish' => false,
            'utensils' => ['Plaque de cuisson'],
            'foodGroups' => [['group' => 'vegetable', 'ingredient' => 'Courgettes']],
            'spices' => [self::cumin()],
        ];
    }

    /**
     * The v2 form served by the API for `modelRecipe()`'s steps.
     *
     * @return array<string, mixed>
     */
    private static function servedForm(): array
    {
        return [
            'recipeName' => 'Courgettes rôties au cumin',
            'steps' => self::stepTexts(),
            'stepDetails' => [
                ['minutes' => 10, 'attention' => 'passive', 'after' => [], 'equipment' => 'oven', 'ovenTemperature' => 200],
                ['minutes' => 8, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
                ['minutes' => 20, 'attention' => 'passive', 'after' => [1, 2], 'equipment' => 'oven', 'ovenTemperature' => 200],
            ],
            'spices' => [],
        ];
    }

    /** @return array<string, mixed> */
    private static function cumin(): array
    {
        return [
            'label' => 'Cumin moulu',
            'key' => 'cumin-moulu',
            'amount' => 0.5,
            'measure' => 'teaspoon',
            'step' => 3,
            'technique' => 'bloom_in_fat',
            'how' => 'Le faire chauffer 30 secondes dans l\'huile avant les courgettes.',
        ];
    }

    /**
     * @param array<string, mixed> $overrides
     *
     * @return array<string, mixed>
     */
    private static function spice(array $overrides = []): array
    {
        return $overrides + self::cumin();
    }

    /**
     * A recipe as the 39c1e9e normalizer produced it (a fixed point of it).
     *
     * @return array<string, mixed>
     */
    private static function v1Recipe(): array
    {
        return [
            'recipeName' => 'Riz sauté aux courgettes',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 25,
            'summary' => 'Un riz poêlé simple.',
            'includesSideDish' => false,
            'utensils' => ['Poêle', 'Planche à découper'],
            'ingredientsFromInventory' => [
                ['label' => 'Riz', 'quantity' => 150.0, 'unit' => 'g', 'essential' => true, 'key' => 'riz'],
                ['label' => 'Courgettes', 'quantity' => 2.0, 'unit' => 'piece', 'essential' => true, 'key' => 'courgette'],
            ],
            'missingIngredients' => [
                ['label' => 'Ciboulette', 'quantity' => 5.0, 'unit' => 'g', 'essential' => false],
            ],
            'substitutions' => [],
            'steps' => ['Cuire le riz.', 'Couper les courgettes en dés.', 'Faire sauter le tout 5 minutes.'],
            'stockConsumptionProposal' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 150.0, 'unit' => 'g'],
                ['key' => 'courgette', 'label' => 'Courgettes', 'quantity' => 2.0, 'unit' => 'piece'],
            ],
        ];
    }

    /** @return array<string, mixed> */
    private static function recipeSchema(): array
    {
        return RecipeSchema::definition()['properties']['recipes']['items'];
    }

    /**
     * Every schema node that declares properties, by path.
     *
     * @param array<string, mixed> $node
     *
     * @return array<string, array<string, mixed>>
     */
    private static function objectNodes(array $node, string $path): array
    {
        $found = [];

        if (isset($node['properties']) || 'object' === ($node['type'] ?? null)) {
            $found[$path] = $node;
        }

        foreach ($node['properties'] ?? [] as $name => $child) {
            $found += self::objectNodes($child, $path.'.'.$name);
        }

        if (isset($node['items']) && is_array($node['items'])) {
            $found += self::objectNodes($node['items'], $path.'[]');
        }

        return $found;
    }
}
