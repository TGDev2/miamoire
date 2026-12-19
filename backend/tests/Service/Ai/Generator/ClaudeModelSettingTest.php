<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\Generator;

use Anthropic\Client;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\GenerationTask;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use GuzzleHttp\Client as GuzzleClient;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Middleware;
use GuzzleHttp\Psr7\Response;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\Yaml\Yaml;

/**
 * The Claude fallback model is a setting (ANTHROPIC_MODEL), never a constant in
 * the code, and the paid fallback stays off while ANTHROPIC_API_KEY is empty.
 */
class ClaudeModelSettingTest extends KernelTestCase
{
    private const SERVICE = 'App\\Service\\Ai\\Generator\\ClaudeRecipeGenerator';

    private const SCHEMA = ['type' => 'object', 'properties' => ['recipes' => ['type' => 'array']]];

    /** A valid Anthropic message: the text block is what generate() returns. */
    private const MESSAGE = '{"id":"msg_test","type":"message","role":"assistant","model":"claude-test-model","content":[{"type":"text","text":"{}"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}';

    // --- no model written in the code ----------------------------------------

    public function testTheGeneratorSourceHasNoModelConstantNorHardCodedClaudeIdentifier(): void
    {
        $source = (string) file_get_contents(self::backendPath('src/Service/Ai/Generator/ClaudeRecipeGenerator.php'));
        self::assertNotSame('', $source);

        self::assertSame(0, preg_match('/\bconst\s+MODEL\b/', $source), 'ClaudeRecipeGenerator still declares a MODEL constant.');
        self::assertSame(0, preg_match('/[\'"]claude-/', $source), 'ClaudeRecipeGenerator still writes a claude-* model identifier in its code.');
    }

    public function testTheModelIsTheLastConstructorParameterAsAnEmptyByDefaultString(): void
    {
        $parameters = (new \ReflectionClass(ClaudeRecipeGenerator::class))->getConstructor()?->getParameters() ?? [];
        self::assertNotSame([], $parameters);

        $last = $parameters[array_key_last($parameters)];

        self::assertSame('anthropicModel', $last->getName());
        self::assertSame('string', (string) $last->getType());
        self::assertTrue($last->isDefaultValueAvailable(), 'The $anthropicModel parameter has no default value.');
        self::assertSame('', $last->getDefaultValue());
    }

    // --- model() --------------------------------------------------------------

    /** @return iterable<string, array{string, string}> */
    public static function modelValues(): iterable
    {
        yield 'as configured' => ['claude-test-model', 'claude-test-model'];
        yield 'leading and trailing spaces' => ["  claude-test-model \t\n", 'claude-test-model'];
        yield 'blank' => ['   ', ''];
        yield 'empty' => ['', ''];
    }

    #[DataProvider('modelValues')]
    public function testModelReturnsTheConfiguredValueTrimmed(string $configured, string $expected): void
    {
        $generator = $this->generator(apiKey: 'sk-test', model: $configured);

        self::assertSame($expected, $generator->model());
    }

    // --- isConfigured() and configurationHint() ---------------------------------

    /** @return iterable<string, array{string, string, bool, string}> */
    public static function configurations(): iterable
    {
        yield 'no key, no model' => ['', '', false, 'ANTHROPIC_API_KEY'];
        yield 'no key, a model' => ['', 'claude-test-model', false, 'ANTHROPIC_API_KEY'];
        yield 'blank key, a model' => ['   ', 'claude-test-model', false, 'ANTHROPIC_API_KEY'];
        yield 'a key, no model' => ['sk-test', '', false, 'ANTHROPIC_MODEL'];
        yield 'a key, a blank model' => ['sk-test', "  \t ", false, 'ANTHROPIC_MODEL'];
        yield 'a key and a model' => ['sk-test', 'claude-test-model', true, ''];
    }

    #[DataProvider('configurations')]
    public function testItIsConfiguredOnlyWithAKeyAndAModel(string $key, string $model, bool $configured, string $hint): void
    {
        $generator = $this->generator(apiKey: $key, model: $model);

        self::assertSame($configured, $generator->isConfigured());

        if (!$configured) {
            self::assertSame($hint, $generator->configurationHint());
        }
    }

    // --- the model reaches Anthropic ----------------------------------------------

    public function testGenerateSendsTheConfiguredModelToAnthropic(): void
    {
        $history = [];
        $generator = $this->generator(apiKey: 'sk-test', model: ' claude-test-model ', history: $history);

        $text = $generator->generate('Tu proposes des recettes.', '{"stock":[]}', self::SCHEMA);

        self::assertSame('{}', $text, 'The simulated Anthropic message was not read: the fake transport is not in use.');
        self::assertNotSame([], $history, 'No request reached the fake transport.');

        $body = json_decode((string) $history[0]['request']->getBody(), true);
        self::assertIsArray($body);
        self::assertSame('claude-test-model', $body['model'] ?? null);
    }

    // --- wiring ------------------------------------------------------------------

    public function testTheEnvironmentFileDeclaresAModelAndNoKey(): void
    {
        $env = (new Dotenv())->parse((string) file_get_contents(self::backendPath('.env')));

        self::assertArrayHasKey('ANTHROPIC_MODEL', $env, 'backend/.env does not declare ANTHROPIC_MODEL.');
        self::assertNotSame('', trim($env['ANTHROPIC_MODEL']));
        self::assertNotSame('claude-opus-5', trim($env['ANTHROPIC_MODEL']));

        self::assertArrayHasKey('ANTHROPIC_API_KEY', $env);
        self::assertSame('', $env['ANTHROPIC_API_KEY'], 'The Claude fallback must stay off by default.');
    }

    public function testTheServiceWiresTheModelFromTheEnvironmentAndTheKernelBoots(): void
    {
        $services = Yaml::parseFile(self::backendPath('config/services.yaml'))['services'] ?? [];

        self::assertSame(
            '%env(ANTHROPIC_MODEL)%',
            $services[self::SERVICE]['arguments']['$anthropicModel'] ?? null,
            'services.yaml does not wire $anthropicModel to %env(ANTHROPIC_MODEL)%.',
        );

        // The compiled container rejects an argument the constructor does not have.
        self::bootKernel();
        self::assertSame('test', self::$kernel?->getEnvironment());
    }

    // --- off by default -----------------------------------------------------------

    public function testWithoutAnAnthropicKeyTheChainHasNoClaudeAttempt(): void
    {
        $factory = new RecipeGeneratorFactory(
            $this->gemini('AIza-test'),
            $this->generator(apiKey: '', model: 'claude-test-model'),
            new NullLogger(),
            'gemini,claude',
        );

        foreach ([GenerationTask::Recipes, GenerationTask::Receipts] as $task) {
            $chain = $factory->forTask($task);

            self::assertInstanceOf(GeminiRecipeGenerator::class, $chain, 'The chain should hold the Gemini attempt alone.');
            self::assertNotInstanceOf(ClaudeRecipeGenerator::class, $chain);
        }

        self::assertInstanceOf(GeminiRecipeGenerator::class, $factory->create());
    }

    // --- documentation ------------------------------------------------------------

    public function testTheReadmeDocumentsTheModelInTheFallbackSection(): void
    {
        $readme = str_replace("\r\n", "\n", (string) file_get_contents(self::backendPath('../README.md')));

        $start = strpos($readme, '#### Le secours, quand le quota gratuit tombe');
        self::assertNotFalse($start, 'The fallback section is missing from the README.');

        // Up to the next heading (## to ######): a single # is a comment of a code block.
        $rest = substr($readme, $start + 5);
        $end = preg_match('/\n#{2,6} /', $rest, $match, PREG_OFFSET_CAPTURE) ? $match[0][1] : \strlen($rest);
        $section = substr($rest, 0, $end);

        self::assertStringContainsString('ANTHROPIC_MODEL', $section, 'The README fallback section does not mention ANTHROPIC_MODEL.');

        $env = (new Dotenv())->parse((string) file_get_contents(self::backendPath('.env')));
        $default = trim($env['ANTHROPIC_MODEL'] ?? '');
        self::assertNotSame('', $default, 'backend/.env declares no default model to document.');
        self::assertStringContainsString($default, $section, 'The README does not show the default model.');

        // The reminder is prose: a paragraph outside the code blocks that ties
        // the key to the fallback being off.
        $prose = (string) preg_replace('/```.*?```/s', '', $section);
        $reminders = array_filter(
            preg_split('/\n\s*\n/', $prose) ?: [],
            static fn (string $paragraph): bool => str_contains($paragraph, 'ANTHROPIC_API_KEY')
                && 1 === preg_match('/éteint|désactiv|inactif|sans effet|aucun appel/iu', $paragraph),
        );
        self::assertNotSame([], $reminders, 'The README does not say that Claude stays off while ANTHROPIC_API_KEY is empty.');
    }

    // --- helpers --------------------------------------------------------------------

    private static function backendPath(string $relative): string
    {
        return \dirname(__DIR__, 4).'/'.$relative;
    }

    private function gemini(string $key): GeminiRecipeGenerator
    {
        return new GeminiRecipeGenerator(new MockHttpClient(), new NullLogger(), $key, 'gemini-test-model');
    }

    /**
     * A Claude generator whose Anthropic client talks to a fake PSR-18 transport
     * that answers one valid message and records the requests.
     *
     * @param list<array{request: \Psr\Http\Message\RequestInterface}> $history
     */
    private function generator(string $apiKey, string $model, array &$history = []): ClaudeRecipeGenerator
    {
        $stack = HandlerStack::create(new MockHandler([
            new Response(200, ['Content-Type' => 'application/json'], self::MESSAGE),
        ]));
        $stack->push(Middleware::history($history));

        return new ClaudeRecipeGenerator(
            new Client(apiKey: $apiKey, requestOptions: ['transporter' => new GuzzleClient(['handler' => $stack])]),
            new NullLogger(),
            'medium',
            $apiKey,
            $model,
        );
    }
}
