<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\Generator;

use Anthropic\Client;
use App\Exception\StockException;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\GenerationTask;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorUnavailableException;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\AbstractLogger;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/**
 * Une chaîne de modèles Gemini et un niveau de réflexion par tâche (recettes,
 * tickets), avec repli sur GEMINI_MODEL quand la liste de la tâche est vide.
 */
class GeminiTaskChainsTest extends KernelTestCase
{
    private const SCHEMA = ['type' => 'object', 'properties' => ['recipes' => ['type' => 'array']]];

    /** Corps d'un 400 qui ne nomme pas un modèle inconnu. */
    private const BAD_REQUEST = ['error' => [
        'code' => 400,
        'status' => 'INVALID_ARGUMENT',
        'message' => 'Invalid value for thinking_level.',
    ]];

    private const QUOTA = ['error' => [
        'code' => 429,
        'status' => 'RESOURCE_EXHAUSTED',
        'message' => 'You exceeded your current quota.',
    ]];

    /** @var list<array<string, mixed>> JSON bodies sent to Gemini, in order. */
    private array $requests = [];

    // --- GenerationTask ------------------------------------------------------

    public function testGenerationTaskIsAStringEnumWithExactlyRecipesAndReceipts(): void
    {
        self::assertTrue(enum_exists(GenerationTask::class), 'The enum App\Service\Ai\Generator\GenerationTask does not exist.');

        $enum = new \ReflectionEnum(GenerationTask::class);
        self::assertTrue($enum->isBacked());
        self::assertSame('string', (string) $enum->getBackingType());

        $cases = [];
        foreach (GenerationTask::cases() as $case) {
            $cases[$case->name] = $case->value;
        }

        self::assertSame(['Recipes' => 'recipes', 'Receipts' => 'receipts'], $cases);
    }

    // --- models() per task ---------------------------------------------------

    public function testWithoutTaskListsBothTasksUseGeminiModel(): void
    {
        $generator = new GeminiRecipeGenerator($this->client([]), new NullLogger(), 'k', 'gemini-a, gemini-b');

        self::assertSame(['gemini-a', 'gemini-b'], $generator->models(GenerationTask::Recipes));
        self::assertSame(['gemini-a', 'gemini-b'], $generator->models(GenerationTask::Receipts));
        self::assertSame($generator->models(GenerationTask::Recipes), $generator->models());
    }

    public function testATaskListIsParsedAndABlankOneFallsBackOnGeminiModel(): void
    {
        $generator = $this->gemini(
            model: 'gemini-a',
            recipeModel: ' gemini-x , ,gemini-y ',
            receiptModel: ' , ',
        );

        self::assertSame(['gemini-x', 'gemini-y'], $generator->models(GenerationTask::Recipes));
        self::assertSame(['gemini-a'], $generator->models(GenerationTask::Receipts));

        $receipts = $this->gemini(model: 'gemini-a', receiptModel: 'gemini-t');

        self::assertSame(['gemini-t'], $receipts->models(GenerationTask::Receipts));
    }

    public function testWithModelLocksEveryTaskOnThatModelAndKeepsTheThinkingLevels(): void
    {
        $generator = $this->gemini(
            model: 'gemini-a',
            recipeModel: 'gemini-x,gemini-y',
            receiptModel: 'gemini-t',
            recipeThinking: 'medium',
            receiptThinking: 'low',
        );

        $locked = $generator->withModel('gemini-z');

        self::assertSame(['gemini-z'], $locked->models(GenerationTask::Recipes));
        self::assertSame(['gemini-z'], $locked->models(GenerationTask::Receipts));
        self::assertSame($generator->thinkingLevel(GenerationTask::Recipes), $locked->thinkingLevel(GenerationTask::Recipes));
        self::assertSame($generator->thinkingLevel(GenerationTask::Receipts), $locked->thinkingLevel(GenerationTask::Receipts));
    }

    // --- thinkingLevel() -----------------------------------------------------

    public function testAThinkingLevelIsTrimmedAndLowercased(): void
    {
        self::assertSame('medium', $this->gemini(recipeThinking: ' Medium ')->thinkingLevel(GenerationTask::Recipes));
    }

    /** @return iterable<string, array{string, string}> */
    public static function knownLevels(): iterable
    {
        foreach (['recipes', 'receipts'] as $task) {
            foreach (['minimal', 'low', 'medium', 'high', 'xhigh'] as $level) {
                yield "$task $level" => [$task, $level];
            }
        }
    }

    #[DataProvider('knownLevels')]
    public function testEveryKnownThinkingLevelIsKept(string $task, string $level): void
    {
        $generator = 'recipes' === $task
            ? $this->gemini(recipeThinking: $level)
            : $this->gemini(receiptThinking: $level);

        self::assertSame($level, $generator->thinkingLevel(GenerationTask::from($task)));
    }

    public function testAnEmptyThinkingLevelMeansNone(): void
    {
        $generator = $this->gemini();

        self::assertNull($generator->thinkingLevel(GenerationTask::Recipes));
        self::assertNull($generator->thinkingLevel(GenerationTask::Receipts));
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function unknownLevels(): iterable
    {
        foreach (['max', 'turbo'] as $value) {
            yield "recipes $value" => ['recipes', $value, 'GEMINI_RECIPE_THINKING'];
            yield "receipts $value" => ['receipts', $value, 'GEMINI_RECEIPT_THINKING'];
        }
    }

    #[DataProvider('unknownLevels')]
    public function testAnUnknownThinkingLevelIsIgnoredWithAWarning(string $task, string $value, string $variable): void
    {
        $logger = $this->recordingLogger();
        $generator = 'recipes' === $task
            ? $this->gemini(logger: $logger, recipeThinking: $value)
            : $this->gemini(logger: $logger, receiptThinking: $value);

        self::assertNull($generator->thinkingLevel(GenerationTask::from($task)));
        self::assertTrue(
            $this->hasRecord($logger, 'warning', static fn (array $context): bool => ($context['variable'] ?? null) === $variable
                && ($context['value'] ?? null) === $value),
            sprintf('A warning with context variable=%s and value=%s must be logged.', $variable, $value),
        );
    }

    // --- request body --------------------------------------------------------

    public function testTheChosenThinkingLevelIsSentInGenerationConfig(): void
    {
        $generator = $this->gemini(http: $this->client([[200, $this->text('{"recipes":[]}')], [200, $this->text('{"recipes":[]}')]]));

        $generator->withThinkingLevel(null)->generate('sys', 'user', self::SCHEMA);
        $generator->withThinkingLevel('low')->generate('sys', 'user', self::SCHEMA);

        $expected = [
            'model' => 'gemini-a',
            'system_instruction' => 'sys',
            'input' => 'user',
            'response_format' => ['type' => 'text', 'mime_type' => 'application/json', 'schema' => self::SCHEMA],
        ];

        self::assertCount(2, $this->requests);
        self::assertArrayNotHasKey('generation_config', $this->requests[0]);
        self::assertEquals($expected, $this->requests[0]);
        self::assertEquals($expected + ['generation_config' => ['thinking_level' => 'low']], $this->requests[1]);
    }

    // --- replay without the thinking level -----------------------------------

    public function testARefusedThinkingLevelIsReplayedOnceWithoutIt(): void
    {
        $logger = $this->recordingLogger();
        $generator = $this->gemini(
            http: $this->client([
                [400, self::BAD_REQUEST],
                [200, $this->text('{"from":"replay"}')],
                [200, $this->text('{"from":"next"}')],
            ]),
            logger: $logger,
        )->withThinkingLevel('high');

        $text = $generator->generate('sys', 'user', self::SCHEMA);

        self::assertSame('{"from":"replay"}', $text);
        self::assertCount(2, $this->requests);
        self::assertSame('gemini-a', $this->requests[0]['model']);
        self::assertSame('gemini-a', $this->requests[1]['model']);
        self::assertSame('high', $this->requests[0]['generation_config']['thinking_level'] ?? null);
        self::assertArrayNotHasKey('generation_config', $this->requests[1]);
        self::assertTrue($generator->thinkingLevelRefused());
        self::assertTrue(
            $this->hasRecord($logger, 'warning', static fn (array $context, string $message): bool => 'Niveau de réflexion refusé par Gemini' === $message
                && \array_key_exists('model', $context)
                && \array_key_exists('thinking_level', $context)),
            'The warning « Niveau de réflexion refusé par Gemini » with context keys model and thinking_level must be logged.',
        );

        self::assertSame('{"from":"next"}', $generator->generate('sys', 'user', self::SCHEMA));
        self::assertCount(3, $this->requests);
        self::assertFalse($generator->thinkingLevelRefused());
    }

    public function testA400WithoutThinkingLevelIsNotReplayed(): void
    {
        $generator = $this->gemini(http: $this->client([[400, self::BAD_REQUEST], [200, $this->text('{}')]]))
            ->withThinkingLevel(null);

        try {
            $generator->generate('sys', 'user', self::SCHEMA);
            self::fail('A 400 must raise an exception.');
        } catch (StockException $exception) {
            self::assertNotInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        }

        self::assertCount(1, $this->requests);
    }

    public function testASecond400AfterTheReplayStopsTheChain(): void
    {
        $generator = $this->gemini(http: $this->client([[400, self::BAD_REQUEST], [400, self::BAD_REQUEST], [200, $this->text('{}')]]))
            ->withThinkingLevel('high');

        try {
            $generator->generate('sys', 'user', self::SCHEMA);
            self::fail('A 400 on the replay must raise an exception.');
        } catch (StockException $exception) {
            self::assertNotInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        }

        self::assertCount(2, $this->requests);
    }

    // --- RecipeGeneratorFactory ----------------------------------------------

    public function testEachTaskGetsItsOwnChainAndThinkingLevel(): void
    {
        $factory = $this->factory(
            provider: 'gemini',
            gemini: $this->gemini(
                http: $this->clientByModel([
                    'gemini-r1' => [429, self::QUOTA],
                    'gemini-r2' => [200, $this->text('{"from":"r2"}')],
                    'gemini-t1' => [200, $this->text('{"from":"t1"}')],
                ]),
                apiKey: 'test-key',
                model: 'gemini-a',
                recipeModel: 'gemini-r1,gemini-r2',
                receiptModel: 'gemini-t1',
                recipeThinking: 'medium',
                receiptThinking: 'low',
            ),
        );

        self::assertSame('{"from":"r2"}', $factory->forTask(GenerationTask::Recipes)->generate('sys', 'user', self::SCHEMA));
        self::assertSame([['gemini-r1', 'medium'], ['gemini-r2', 'medium']], $this->sentModelsAndLevels());

        $this->requests = [];
        self::assertSame('{"from":"t1"}', $factory->forTask(GenerationTask::Receipts)->generate('sys', 'user', self::SCHEMA));
        self::assertSame([['gemini-t1', 'low']], $this->sentModelsAndLevels());

        $this->requests = [];
        self::assertSame('{"from":"r2"}', $factory->create()->generate('sys', 'user', self::SCHEMA));
        self::assertSame([['gemini-r1', 'medium'], ['gemini-r2', 'medium']], $this->sentModelsAndLevels());
    }

    public function testAttemptsListsEveryExpandedAttemptConfiguredOrNot(): void
    {
        $factory = $this->factory(
            provider: 'gemini,claude',
            gemini: $this->gemini(apiKey: 'test-key', model: 'gemini-a', recipeModel: 'gemini-r1,gemini-r2'),
            claude: $this->claude(''),
        );

        $attempts = $factory->attempts(GenerationTask::Recipes);

        self::assertCount(3, $attempts);
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[0]);
        self::assertSame(['gemini-r1'], $attempts[0]->models(GenerationTask::Recipes));
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[1]);
        self::assertSame(['gemini-r2'], $attempts[1]->models(GenerationTask::Recipes));
        self::assertInstanceOf(ClaudeRecipeGenerator::class, $attempts[2]);
        self::assertFalse($attempts[2]->isConfigured());
    }

    public function testForTaskKeepsOnlyTheConfiguredAttempts(): void
    {
        $claude = $this->createMock(ClaudeRecipeGenerator::class);
        $claude->method('isConfigured')->willReturn(false);
        $claude->method('label')->willReturn('Claude');
        $claude->method('configurationHint')->willReturn('ANTHROPIC_API_KEY');
        $claude->expects(self::never())->method('generate');

        $factory = $this->factory(
            provider: 'gemini,claude',
            gemini: $this->gemini(
                http: $this->clientByModel([
                    'gemini-r1' => [429, self::QUOTA],
                    'gemini-r2' => [429, self::QUOTA],
                ]),
                apiKey: 'test-key',
                model: 'gemini-a',
                recipeModel: 'gemini-r1,gemini-r2',
            ),
            claude: $claude,
        );

        self::assertCount(3, $factory->attempts(GenerationTask::Recipes));

        try {
            $factory->forTask(GenerationTask::Recipes)->generate('sys', 'user', self::SCHEMA);
            self::fail('Two saturated models and no configured fallback must raise an exception.');
        } catch (RecipeGeneratorUnavailableException) {
        }

        self::assertSame([['gemini-r1', null], ['gemini-r2', null]], $this->sentModelsAndLevels());
    }

    public function testAReceiptProviderWithoutItsKeyNamesThatKey(): void
    {
        $factory = $this->factory(
            provider: 'gemini',
            receiptProvider: 'claude',
            gemini: $this->gemini(apiKey: 'test-key'),
            claude: $this->claude(''),
        );

        $this->expectException(StockException::class);
        $this->expectExceptionMessageMatches('/ANTHROPIC_API_KEY/');

        $factory->forTask(GenerationTask::Receipts);
    }

    public function testAnEmptyReceiptProviderFollowsRecipeProviderWithTheReceiptModels(): void
    {
        $factory = $this->factory(
            provider: 'gemini,claude',
            receiptProvider: '',
            gemini: $this->gemini(
                apiKey: 'test-key',
                model: 'gemini-a',
                recipeModel: 'gemini-r1',
                receiptModel: 'gemini-t1,gemini-t2',
            ),
            claude: $this->claude(''),
        );

        $attempts = $factory->attempts(GenerationTask::Receipts);

        self::assertCount(3, $attempts);
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[0]);
        self::assertSame(['gemini-t1'], $attempts[0]->models(GenerationTask::Receipts));
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[1]);
        self::assertSame(['gemini-t2'], $attempts[1]->models(GenerationTask::Receipts));
        self::assertInstanceOf(ClaudeRecipeGenerator::class, $attempts[2]);
    }

    // --- configuration -------------------------------------------------------

    public function testDotEnvDeclaresThePerTaskVariables(): void
    {
        $env = $this->dotEnv();

        foreach (['GEMINI_RECIPE_MODEL', 'GEMINI_RECEIPT_MODEL', 'GEMINI_RECIPE_THINKING', 'GEMINI_RECEIPT_THINKING'] as $variable) {
            self::assertTrue($this->declares($env, $variable), sprintf('backend/.env must declare %s.', $variable));
        }
    }

    public function testTheContainerBuildsAGeminiAttemptForEachTask(): void
    {
        self::bootKernel();
        $factory = static::getContainer()->get(RecipeGeneratorFactory::class);
        self::assertInstanceOf(RecipeGeneratorFactory::class, $factory);

        foreach (GenerationTask::cases() as $task) {
            $gemini = array_filter(
                $factory->attempts($task),
                fn (object $attempt): bool => $this->isGeminiWithModels($attempt),
            );

            self::assertNotEmpty($gemini, sprintf('The %s chain must hold a Gemini attempt with a model.', $task->value));
        }
    }

    public function testReceiptReaderUsesTheReceiptsChain(): void
    {
        $source = $this->receiptReaderSource();

        self::assertTrue(
            str_contains($source, 'forTask(GenerationTask::Receipts)'),
            'ReceiptReader must get its generator through forTask(GenerationTask::Receipts).',
        );
        self::assertFalse($this->callsMethod($source, 'create'), 'ReceiptReader must no longer call create(.');
        self::assertFalse($this->callsMethod($source, 'forProvider'), 'ReceiptReader must no longer call forProvider(.');
    }

    // --- witnesses: each helper answers yes on what already exists ----------

    public function testWitnessTheRequestRecorderSeesTodaysBody(): void
    {
        $client = $this->client([[200, $this->text('{}')]]);
        (new GeminiRecipeGenerator($client, new NullLogger(), 'k', 'gemini-a'))->generate('sys', 'user', self::SCHEMA);

        self::assertCount(1, $this->requests);
        self::assertSame('gemini-a', $this->requests[0]['model']);
        self::assertSame([['gemini-a', null]], $this->sentModelsAndLevels());
    }

    public function testWitnessTheRecordingLoggerFindsAWarning(): void
    {
        $logger = $this->recordingLogger();
        $logger->warning('message', ['variable' => 'X', 'value' => 'y']);

        self::assertTrue($this->hasRecord($logger, 'warning', static fn (array $context, string $message): bool => 'message' === $message
            && 'X' === $context['variable'] && 'y' === $context['value']));
    }

    public function testWitnessTheDotEnvReaderFindsAnExistingVariable(): void
    {
        self::assertTrue($this->declares($this->dotEnv(), 'GEMINI_MODEL'));
        self::assertTrue($this->declares($this->dotEnv(), 'RECEIPT_PROVIDER'));
    }

    public function testWitnessTheCallDetectorFindsAnExistingCall(): void
    {
        self::assertTrue($this->callsMethod($this->receiptReaderSource(), 'generate'));
    }

    public function testWitnessTheContainerHoldsTodaysGeminiAttempt(): void
    {
        self::bootKernel();
        $factory = static::getContainer()->get(RecipeGeneratorFactory::class);
        self::assertInstanceOf(RecipeGeneratorFactory::class, $factory);

        self::assertTrue($this->isGeminiWithModels($factory->selected()));
    }

    // --- helpers -------------------------------------------------------------

    private function gemini(
        ?MockHttpClient $http = null,
        ?LoggerInterface $logger = null,
        string $apiKey = 'k',
        string $model = 'gemini-a',
        string $recipeModel = '',
        string $receiptModel = '',
        string $recipeThinking = '',
        string $receiptThinking = '',
    ): GeminiRecipeGenerator {
        return new GeminiRecipeGenerator(
            $http ?? $this->client([]),
            $logger ?? new NullLogger(),
            $apiKey,
            $model,
            recipeModel: $recipeModel,
            receiptModel: $receiptModel,
            recipeThinking: $recipeThinking,
            receiptThinking: $receiptThinking,
        );
    }

    private function claude(string $apiKey): ClaudeRecipeGenerator
    {
        return new ClaudeRecipeGenerator(new Client(apiKey: $apiKey), new NullLogger(), 'medium', $apiKey);
    }

    private function factory(
        string $provider,
        GeminiRecipeGenerator $gemini,
        ?ClaudeRecipeGenerator $claude = null,
        string $receiptProvider = '',
    ): RecipeGeneratorFactory {
        return new RecipeGeneratorFactory(
            $gemini,
            $claude ?? $this->claude(''),
            new NullLogger(),
            $provider,
            receiptProvider: $receiptProvider,
        );
    }

    /**
     * Answers each request with the next scripted response, recording its body.
     *
     * @param list<array{int, array<string, mixed>}> $responses
     */
    private function client(array $responses): MockHttpClient
    {
        return new MockHttpClient(function (string $method, string $url, array $options) use (&$responses): MockResponse {
            $this->requests[] = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            [$status, $body] = array_shift($responses) ?? [500, ['error' => ['message' => 'no scripted response left']]];

            return $this->response($status, $body);
        });
    }

    /**
     * Answers each request by the model it names, recording its body.
     *
     * @param array<string, array{int, array<string, mixed>}> $byModel
     */
    private function clientByModel(array $byModel): MockHttpClient
    {
        return new MockHttpClient(function (string $method, string $url, array $options) use ($byModel): MockResponse {
            $body = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            $this->requests[] = $body;
            [$status, $payload] = $byModel[$body['model'] ?? ''] ?? [500, ['error' => ['message' => 'unexpected model']]];

            return $this->response($status, $payload);
        });
    }

    /** @param array<string, mixed> $body */
    private function response(int $status, array $body): MockResponse
    {
        return new MockResponse(
            json_encode($body, \JSON_THROW_ON_ERROR),
            ['http_code' => $status, 'response_headers' => ['content-type' => 'application/json']],
        );
    }

    /** @return array<string, mixed> a readable Interactions API answer */
    private function text(string $text): array
    {
        return [
            'status' => 'completed',
            'steps' => [
                ['type' => 'thought', 'signature' => 'abc'],
                ['type' => 'model_output', 'content' => [['type' => 'text', 'text' => $text]]],
            ],
        ];
    }

    /** @return list<array{mixed, mixed}> [model, thinking_level or null] per recorded request */
    private function sentModelsAndLevels(): array
    {
        return array_map(
            static fn (array $body): array => [$body['model'] ?? null, $body['generation_config']['thinking_level'] ?? null],
            $this->requests,
        );
    }

    private function recordingLogger(): RecordingLogger
    {
        return new RecordingLogger();
    }

    /** @param callable(array<string, mixed>, string): bool $matches */
    private function hasRecord(RecordingLogger $logger, string $level, callable $matches): bool
    {
        foreach ($logger->records as [$recordLevel, $message, $context]) {
            if ($level === $recordLevel && $matches($context, $message)) {
                return true;
            }
        }

        return false;
    }

    private function isGeminiWithModels(object $attempt): bool
    {
        return $attempt instanceof GeminiRecipeGenerator && [] !== $attempt->models();
    }

    private function backendDir(): string
    {
        return \dirname(__DIR__, 4);
    }

    private function dotEnv(): string
    {
        return (string) file_get_contents($this->backendDir().'/.env');
    }

    private function declares(string $env, string $variable): bool
    {
        return 1 === preg_match('/^'.preg_quote($variable, '/').'=/m', $env);
    }

    private function receiptReaderSource(): string
    {
        return (string) file_get_contents($this->backendDir().'/src/Service/GroceryReturn/ReceiptReader.php');
    }

    private function callsMethod(string $source, string $method): bool
    {
        return 1 === preg_match('/->\s*'.preg_quote($method, '/').'\s*\(/', $source);
    }
}

/** Keeps every log record: [level, message, context]. */
final class RecordingLogger extends AbstractLogger
{
    /** @var list<array{string, string, array<string, mixed>}> */
    public array $records = [];

    public function log($level, string|\Stringable $message, array $context = []): void
    {
        $this->records[] = [(string) $level, (string) $message, $context];
    }
}
