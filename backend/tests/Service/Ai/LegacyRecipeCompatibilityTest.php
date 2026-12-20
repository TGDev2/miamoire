<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai;

use App\Entity\Household;
use App\Entity\SavedRecipe;
use App\Http\ApiPresenter;
use App\Service\Ai\Import\RecipeBlockExtractor;
use App\Service\Ai\Import\RecipeImportFormat;
use App\Service\Ai\RecipeNormalizer;
use App\Service\Food\FoodCutLexicon;
use App\Service\Food\FoodTermMatcher;
use App\Service\Freshness\EffectiveUseByCalculator;
use App\Service\Freshness\ShelfLifeEstimator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\TestCase;

/**
 * The recipe format v2 must not break what already exists.
 *
 * The app installed on some phones (39c1e9e) reads `steps` as a list of texts
 * and saves recipes with steps as texts; recipes saved in v1 are never
 * rewritten; import blocks written before v2 must still import. Meanwhile the
 * import block asked from another assistant moves to the new format, with its
 * steps as objects and its spices.
 */
class LegacyRecipeCompatibilityTest extends TestCase
{
    private const FIXTURES = __DIR__.'/../../Fixtures/legacy-app/';

    private const STEP_FIELDS = ['text', 'minutes', 'attention', 'after', 'equipment', 'ovenTemperature'];

    private const SPICE_FIELDS = ['label', 'key', 'amount', 'measure', 'step', 'technique', 'how'];

    private RecipeNormalizer $normalizer;

    protected function setUp(): void
    {
        $this->normalizer = new RecipeNormalizer();
    }

    // ------------------------------------------------- the app of 39c1e9e

    public function testTheSaveBodyOfTheInstalledAppIsNormalizedWithItsStepTexts(): void
    {
        $body = self::fixture('save-recipe.json');
        $sent = $body['recipe']['steps'];

        $normalized = $this->normalizer->normalize($body['recipe']);

        self::assertSame($sent, $normalized['steps']);
        self::assertSame([], $normalized['stepDetails']);
        self::assertSame([], $normalized['spices']);
    }

    public function testASavedV1RecipeIsServedByteForByteWithSchemaVersionOne(): void
    {
        $recipe = self::fixture('saved-recipe-v1.json');
        $saved = new SavedRecipe(new Household('Foyer de test'), $recipe['recipeName'], $recipe, str_repeat('a', 64), 1);

        $served = self::presenter()->savedRecipe($saved);

        self::assertSame(1, $served['schemaVersion']);
        self::assertSame(self::json($recipe), self::json($served['recipe']), 'a v1 recipe is served exactly as it was saved');
    }

    public function testTheServedV2FormOfARecipeWithStepObjectsHasOnlyTextSteps(): void
    {
        $texts = ['Préchauffer le four à 200 °C.', 'Couper les courgettes en rondelles.', 'Enfourner 20 minutes.'];
        $recipe = self::recipeWithStepObjects($texts);

        $normalized = $this->normalizer->normalize($recipe);
        $saved = new SavedRecipe(
            new Household('Foyer de test'),
            $normalized['recipeName'],
            $normalized,
            $this->normalizer->fingerprint($normalized),
            RecipeNormalizer::CURRENT_SCHEMA_VERSION,
        );
        $served = self::presenter()->savedRecipe($saved);

        foreach ([$normalized['steps'], $served['recipe']['steps']] as $steps) {
            self::assertSame($texts, $steps);
            self::assertContainsOnly('string', $steps);
        }
    }

    // ------------------------------------------------- the new import block

    public function testTheExampleShowsStepsAsObjectsWithTheSixFields(): void
    {
        $steps = self::exampleSteps();

        self::assertNotEmpty($steps);

        foreach ($steps as $position => $step) {
            foreach (self::STEP_FIELDS as $field) {
                self::assertArrayHasKey($field, $step, sprintf('step %d of RecipeImportFormat::EXAMPLE lacks "%s"', $position + 1, $field));
            }
        }
    }

    public function testTheExampleShowsASpiceWithTheSevenFields(): void
    {
        $spices = RecipeImportFormat::EXAMPLE['spices'] ?? null;

        self::assertIsArray($spices, 'RecipeImportFormat::EXAMPLE must show a "spices" list');
        self::assertNotEmpty($spices, 'RecipeImportFormat::EXAMPLE must show at least one spice');

        foreach ($spices as $position => $spice) {
            self::assertIsArray($spice);

            foreach (self::SPICE_FIELDS as $field) {
                self::assertArrayHasKey($field, $spice, sprintf('spice %d of RecipeImportFormat::EXAMPLE lacks "%s"', $position + 1, $field));
            }
        }
    }

    public function testTheInstructionsShowTheStepAndSpiceFields(): void
    {
        $instructions = RecipeImportFormat::instructions();

        foreach ([...self::STEP_FIELDS, ...self::SPICE_FIELDS, 'spices'] as $field) {
            self::assertStringContainsString(
                sprintf('"%s":', $field),
                $instructions,
                sprintf('RecipeImportFormat::instructions() does not show the field "%s"', $field),
            );
        }
    }

    public function testTheExtractedExampleKeepsItsStepTextsItsStructureAndItsSpices(): void
    {
        $texts = array_map(static fn (array $step): mixed => $step['text'], self::exampleSteps());
        $spiceLabels = array_map(static fn (array $spice): mixed => $spice['label'], RecipeImportFormat::EXAMPLE['spices'] ?? []);

        // The extractor skips the example by its name: a user pasting the
        // prompt with the answer must not import it. The same shape under a
        // real name is what an assistant writes back.
        $block = ['recipeName' => 'Poêlée de courgettes'] + RecipeImportFormat::EXAMPLE;
        $answer = "Voici la recette.\n\n```json\n".self::json($block)."\n```\n\nBon appétit !";

        $recipes = (new RecipeBlockExtractor())->extract($answer)['recipes'];
        self::assertCount(1, $recipes);

        $normalized = $this->normalizer->normalize($recipes[0]);

        self::assertSame($texts, $normalized['steps'], 'the step texts are kept, in order');
        self::assertNotEmpty($normalized['stepDetails'], 'the structure of the example survives');
        self::assertCount(count($normalized['steps']), $normalized['stepDetails']);
        self::assertNotEmpty($spiceLabels, 'RecipeImportFormat::EXAMPLE must show at least one spice');
        self::assertSame($spiceLabels, array_map(static fn (array $spice): mixed => $spice['label'], $normalized['spices']), 'the spices of the example survive');
    }

    // ------------------------------------------------- the old import block

    public function testAnOldBlockGivesTheSameStepsWithoutStructureNorSpices(): void
    {
        $block = [
            'recipeName' => 'Riz sauté aux courgettes',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 25,
            'summary' => 'Un riz poêlé simple.',
            'includesSideDish' => false,
            'utensils' => ['poêle'],
            'ingredientsFromInventory' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 150, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['  Cuire le riz 10 minutes.  ', 'Couper les courgettes en dés.', '', 'Faire sauter le tout 5 minutes.'],
            'stockConsumptionProposal' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 150, 'unit' => 'g'],
            ],
        ];
        $answer = "## Riz sauté aux courgettes\n\n```json\n".self::json($block)."\n```";

        $recipes = (new RecipeBlockExtractor())->extract($answer)['recipes'];
        self::assertCount(1, $recipes);

        $normalized = $this->normalizer->normalize($recipes[0]);

        // What the normalizer of 39c1e9e kept from these steps: trimmed, the
        // empty one dropped, the order unchanged.
        self::assertSame(
            ['Cuire le riz 10 minutes.', 'Couper les courgettes en dés.', 'Faire sauter le tout 5 minutes.'],
            $normalized['steps'],
        );
        self::assertSame([], $normalized['stepDetails']);
        self::assertSame([], $normalized['spices']);
    }

    // ------------------------------------------------- helpers

    /**
     * The steps of the example, each one an object.
     *
     * @return list<array<string, mixed>>
     */
    private static function exampleSteps(): array
    {
        $steps = RecipeImportFormat::EXAMPLE['steps'];

        foreach ($steps as $position => $step) {
            self::assertIsArray($step, sprintf('step %d of RecipeImportFormat::EXAMPLE must be an object, not a text', $position + 1));
        }

        return $steps;
    }

    /**
     * @param list<string> $texts
     *
     * @return array<string, mixed>
     */
    private static function recipeWithStepObjects(array $texts): array
    {
        $details = [
            ['minutes' => 10, 'attention' => 'passive', 'after' => [], 'equipment' => 'oven', 'ovenTemperature' => 200],
            ['minutes' => 5, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
            ['minutes' => 20, 'attention' => 'passive', 'after' => [1, 2], 'equipment' => 'oven', 'ovenTemperature' => 200],
        ];

        return [
            'recipeName' => 'Courgettes rôties',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 35,
            'summary' => 'Des courgettes rôties au four.',
            'includesSideDish' => false,
            'utensils' => ['Plaque de four'],
            'ingredientsFromInventory' => [
                ['key' => 'courgette', 'label' => 'Courgette', 'quantity' => 2, 'unit' => 'piece', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => array_map(
                static fn (string $text, array $detail): array => ['text' => $text] + $detail,
                $texts,
                $details,
            ),
            'spices' => [
                ['label' => 'Thym séché', 'key' => '', 'amount' => 0.5, 'measure' => 'teaspoon', 'step' => 2, 'technique' => 'sprinkle_to_serve', 'how' => 'Le parsemer sur les courgettes.'],
            ],
            'stockConsumptionProposal' => [
                ['key' => 'courgette', 'label' => 'Courgette', 'quantity' => 2, 'unit' => 'piece'],
            ],
        ];
    }

    /** @return array<string, mixed> */
    private static function fixture(string $name): array
    {
        $content = file_get_contents(self::FIXTURES.$name);
        self::assertIsString($content, 'missing fixture '.$name);

        return json_decode($content, true, 512, \JSON_THROW_ON_ERROR);
    }

    private static function presenter(): ApiPresenter
    {
        $text = new TextNormalizer();
        $matcher = new FoodTermMatcher($text);

        return new ApiPresenter(
            new UnitConverter(),
            new EffectiveUseByCalculator(new ShelfLifeEstimator($text, $matcher)),
            new FoodCutLexicon($matcher),
        );
    }

    private static function json(mixed $value): string
    {
        return json_encode($value, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE | \JSON_UNESCAPED_SLASHES);
    }
}
