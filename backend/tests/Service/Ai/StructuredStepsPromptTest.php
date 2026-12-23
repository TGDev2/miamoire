<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai;

use App\Enum\Unit;
use App\Service\Ai\ChainCheck\ChainCheckCases;
use App\Service\Ai\ChainCheck\JsonSchemaChecker;
use App\Service\Ai\Import\RecipeImportFormat;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSchema;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\Inventory\InventoryDeadlineBucket;
use App\Service\Inventory\InventoryLine;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Short, structured steps: what the system prompt asks of the model, and the
 * answer-format instruction shared by the two prompts that leave the app.
 *
 * No database and no network: the kernel only wires the recipe service, and the
 * system prompt is read through `requestForStock()`, as the chain check does.
 */
class StructuredStepsPromptTest extends KernelTestCase
{
    /** The pure public method both export prompts build their answer format with. */
    private const ANSWER_FORMAT = 'answerFormat';

    private const STEP_FIELDS = ['text', 'minutes', 'attention', 'after', 'equipment', 'ovenTemperature'];

    private const SPICE_FIELDS = ['label', 'key', 'amount', 'measure', 'step', 'technique', 'how'];

    private const BASIC_CONDIMENTS_RULE = 'Les condiments de base présents dans toute cuisine (sel, poivre, eau) ne comptent jamais comme manquants.';

    private static function backendDir(): string
    {
        return dirname(__DIR__, 3);
    }

    private function recipes(): RecipeSuggestionService
    {
        self::bootKernel();
        $service = static::getContainer()->get(RecipeSuggestionService::class);
        self::assertInstanceOf(RecipeSuggestionService::class, $service);

        return $service;
    }

    /** The system prompt the model receives, whitespace collapsed. */
    private function systemPrompt(): string
    {
        $line = new InventoryLine(
            key: 'courgette',
            variantId: 'test-courgette',
            label: 'Courgettes',
            name: 'Courgettes',
            quantity: 500.0,
            unit: Unit::Gram,
            expiresSoon: false,
            alreadyOpened: false,
            earliestExpiration: null,
            expirationIsEstimated: false,
            quantityIsEstimated: false,
            category: null,
            locations: [],
            lotCount: 1,
            buckets: [new InventoryDeadlineBucket(500.0, null, false, false, false)],
        );

        $request = $this->recipes()->requestForStock([$line], new RecipeRequest());

        return self::flat($request['systemPrompt']);
    }

    /** The household cooks now, and reads the name on a phone. */
    public function testARecipeCanBeCookedTodayAndHasAShortName(): void
    {
        $prompt = $this->systemPrompt();

        self::assertStringContainsString("se cuisine AUJOURD'HUI", $prompt);
        self::assertStringContainsString("N'écris jamais « la veille »", $prompt);
        self::assertStringContainsString("`recipeName` se lit d'un coup d'œil : 45 caractères au plus", $prompt);
    }

    private static function flat(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $text));
    }

    /**
     * Whether a match of `$anchor` has a match of `$meaning` within `$window`
     * bytes before or after it: a field and the words that explain it.
     */
    private static function near(string $text, string $anchor, string $meaning, int $window = 160): bool
    {
        if (false === preg_match_all($anchor, $text, $matches, \PREG_OFFSET_CAPTURE)) {
            self::fail(sprintf('Invalid pattern %s.', $anchor));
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

    /** The answer-format instruction, through the method both export prompts call. */
    private static function answerFormat(): string
    {
        self::assertTrue(
            method_exists(RecipeSuggestionService::class, self::ANSWER_FORMAT),
            sprintf('RecipeSuggestionService::%s() is missing: the shared answer-format instruction of manualPrompt() and modificationPrompt().', self::ANSWER_FORMAT),
        );
        $method = new \ReflectionMethod(RecipeSuggestionService::class, self::ANSWER_FORMAT);
        self::assertTrue($method->isPublic(), sprintf('%s() must be public.', self::ANSWER_FORMAT));
        self::assertSame(0, $method->getNumberOfRequiredParameters(), sprintf('%s() must be callable without arguments.', self::ANSWER_FORMAT));

        $target = $method->isStatic()
            ? null
            : (new \ReflectionClass(RecipeSuggestionService::class))->newInstanceWithoutConstructor();
        $format = $method->invoke($target);
        self::assertIsString($format);

        return $format;
    }

    /** The source code of one method of RecipeSuggestionService. */
    private static function methodSource(string $name): string
    {
        $method = new \ReflectionMethod(RecipeSuggestionService::class, $name);
        $file = $method->getFileName();
        self::assertIsString($file);
        $lines = file($file);
        self::assertIsArray($lines);

        return implode('', array_slice($lines, $method->getStartLine() - 1, $method->getEndLine() - $method->getStartLine() + 1));
    }

    /**
     * Every property name declared anywhere in a JSON schema.
     *
     * @param array<string, mixed> $schema
     *
     * @return list<string>
     */
    private static function propertyNames(array $schema): array
    {
        $names = [];

        foreach ($schema as $keyword => $value) {
            if ('properties' === $keyword && is_array($value)) {
                foreach ($value as $name => $child) {
                    $names[] = (string) $name;
                    if (is_array($child)) {
                        $names = [...$names, ...self::propertyNames($child)];
                    }
                }
            } elseif (is_array($value)) {
                $names = [...$names, ...self::propertyNames($value)];
            }
        }

        return $names;
    }

    // --- test helpers, checked on what the repository already holds ----------

    public function testTheNearnessHelperFindsAFieldNextToItsExistingExplanation(): void
    {
        $prompt = $this->systemPrompt();

        self::assertTrue(self::near($prompt, '/`expiresSoon`/u', '/urgente/u'), 'rule 16 already says a date is urgent even without `expiresSoon`');
        self::assertFalse(self::near($prompt, '/`expiresSoon`/u', '/zzz-absent-zzz/u'));
    }

    public function testThePropertyWalkerSeesTheNestedStepProperties(): void
    {
        $names = self::propertyNames(RecipeSchema::definition());

        self::assertContains('recipes', $names);
        self::assertContains('steps', $names);
        self::assertContains('ovenTemperature', $names);
        self::assertContains('technique', $names);
    }

    // --- the system prompt ---------------------------------------------------

    public function testTheSystemPromptAsksForOneActionPerStep(): void
    {
        self::assertMatchesRegularExpression('/une (seule )?action par étape/iu', $this->systemPrompt(), 'the system prompt must ask for one action per step');
    }

    public function testTheSystemPromptNamesEverySixStepFields(): void
    {
        $prompt = $this->systemPrompt();

        foreach (self::STEP_FIELDS as $field) {
            self::assertMatchesRegularExpression(
                sprintf('/[`"]%s[`"]/u', $field),
                $prompt,
                sprintf('the system prompt must name the step field `%s`', $field),
            );
        }
    }

    public function testTheSystemPromptSaysActiveMeansTheCookIsBusy(): void
    {
        self::assertTrue(self::near($this->systemPrompt(), '/\bactive\b/u', '/occupée?/u'), '`active` must be explained as: the cook is busy');
    }

    public function testTheSystemPromptSaysPassiveMeansItHappensAlone(): void
    {
        self::assertTrue(self::near($this->systemPrompt(), '/\bpassive\b/u', '/\bseule?\b/u'), '`passive` must be explained as: it happens alone');
    }

    public function testTheSystemPromptSaysAfterListsTheNumbersOfTheStepsToFinishFirst(): void
    {
        self::assertTrue(self::near($this->systemPrompt(), '/[`"]after[`"]/u', '/numéros?/u'), '`after` must be explained as the numbers of the steps to finish before');
    }

    public function testTheSystemPromptSaysMinutesIsZeroForAStepWithoutDuration(): void
    {
        self::assertTrue(self::near($this->systemPrompt(), '/[`"]minutes[`"]/u', '/(?<![\d.,])0(?![\d.,])/u'), '`minutes` must be said to be 0 when the step has no duration');
    }

    public function testTheSystemPromptAsksForNoScheduleNorOptimizedOrder(): void
    {
        $prompt = $this->systemPrompt();

        foreach (['heure de début', 'planning', 'frise'] as $word) {
            self::assertStringNotContainsStringIgnoringCase($word, $prompt);
        }
    }

    public function testTheSchemaCarriesNoStartEndOrScheduleKey(): void
    {
        $names = self::propertyNames(RecipeSchema::definition());

        foreach (['start', 'end', 'schedule'] as $key) {
            self::assertNotContains($key, $names);
        }
    }

    public function testTheBasicCondimentsRuleIsStillThereUnchanged(): void
    {
        self::assertStringContainsString(self::BASIC_CONDIMENTS_RULE, $this->systemPrompt());
    }

    // --- the answer format of the export prompts -----------------------------

    public function testTheImportBlockDescribesSixStepFieldsAndSevenSpiceFields(): void
    {
        $instructions = RecipeImportFormat::instructions();

        self::assertSame(self::STEP_FIELDS, array_keys(RecipeImportFormat::EXAMPLE['steps'][0]));
        self::assertSame(self::SPICE_FIELDS, array_keys(RecipeImportFormat::EXAMPLE['spices'][0]));
        self::assertStringContainsString(RecipeImportFormat::exampleJson(), $instructions);
    }

    public function testTheAnswerFormatContainsTheImportBlockInstructions(): void
    {
        self::assertStringContainsString(RecipeImportFormat::instructions(), self::answerFormat());
    }

    public function testTheAnswerFormatRefersToTheImportBlock(): void
    {
        $own = str_replace(RecipeImportFormat::instructions(), '', self::answerFormat());

        self::assertStringContainsStringIgnoringCase('bloc d\'import', $own, 'the answer format must send the reader to the import block');
    }

    public function testTheAnswerFormatNoLongerAsksForNumberedTextSteps(): void
    {
        self::assertStringNotContainsStringIgnoringCase('numérot', self::answerFormat());
    }

    public function testBothExportPromptsBuildTheirAnswerFormatWithTheSharedMethod(): void
    {
        self::answerFormat();

        foreach (['manualPrompt', 'modificationPrompt'] as $prompt) {
            $source = self::methodSource($prompt);
            self::assertMatchesRegularExpression(
                sprintf('/\b%s\s*\(/', self::ANSWER_FORMAT),
                $source,
                sprintf('%s() must call %s()', $prompt, self::ANSWER_FORMAT),
            );
            self::assertStringNotContainsStringIgnoringCase('numérot', $source, sprintf('%s() must no longer ask for numbered steps', $prompt));
        }
    }

    // --- the chain check -----------------------------------------------------

    public function testTheChainCheckRecipeCaseUsesTheProductionSchema(): void
    {
        $case = (new ChainCheckCases($this->recipes(), self::backendDir()))->recipeCase();

        self::assertSame(RecipeSchema::definition(), $case->schema);
    }

    public function testAConformingV2AnswerPassesTheChainCheckSchema(): void
    {
        $errors = (new JsonSchemaChecker())->check(['recipes' => [self::v2Recipe()]], RecipeSchema::definition());

        self::assertSame([], $errors);
    }

    public function testAnAnswerWithTextStepsFailsTheChainCheckSchema(): void
    {
        $recipe = self::v2Recipe();
        $recipe['steps'] = ['Couper les courgettes en rondelles.', 'Enfourner 20 minutes à 200 °C.'];

        self::assertNotSame([], (new JsonSchemaChecker())->check(['recipes' => [$recipe]], RecipeSchema::definition()));
    }

    /** @return array<string, mixed> */
    private static function v2Recipe(): array
    {
        return [
            'recipeName' => 'Courgettes rôties',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 30,
            'summary' => 'Des courgettes rôties au four.',
            'ingredientsFromInventory' => [
                ['key' => 'courgette', 'label' => 'Courgettes', 'quantity' => 500, 'unit' => 'g', 'essential' => true, 'assumedCut' => 'none'],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => [
                ['text' => 'Couper les courgettes en rondelles de 1 cm.', 'minutes' => 8, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
                ['text' => 'Enfourner 20 minutes à 200 °C, jusqu\'à ce qu\'elles dorent.', 'minutes' => 20, 'attention' => 'passive', 'after' => [1], 'equipment' => 'oven', 'ovenTemperature' => 200],
            ],
            'stockConsumptionProposal' => [
                ['key' => 'courgette', 'label' => 'Courgettes', 'quantity' => 500, 'unit' => 'g'],
            ],
            'includesSideDish' => false,
            'utensils' => ['Plaque de cuisson'],
            'foodGroups' => [['group' => 'vegetable', 'ingredient' => 'Courgettes']],
            'spices' => [],
        ];
    }
}
