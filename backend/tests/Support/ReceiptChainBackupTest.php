<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Anthropic\Client;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\FallbackRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\GenerationTask;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/**
 * Les tickets gardent gemini-3.6-flash en tête et gemini-3.5-flash-lite en
 * secours, dans backend/.env, dans le README et dans la chaîne réellement
 * construite, tandis que les recettes gardent leur chaîne stricte.
 */
final class ReceiptChainBackupTest extends TestCase
{
    private const RECEIPT_CHAIN = 'gemini-3.6-flash,gemini-3.5-flash-lite';
    private const SCHEMA = ['type' => 'object', 'properties' => ['items' => ['type' => 'array']]];

    /** @var list<array<string, mixed>> JSON bodies sent to Gemini, in order. */
    private array $requests = [];

    /** backend/.env gives the receipt chain gemini-3.6-flash then gemini-3.5-flash-lite, on one exact line. */
    public function testTheEnvironmentFileGivesTheReceiptChainWithItsBackup(): void
    {
        self::assertSame(self::RECEIPT_CHAIN, $this->env()['GEMINI_RECEIPT_MODEL'] ?? null);
        self::assertContains(
            'GEMINI_RECEIPT_MODEL='.self::RECEIPT_CHAIN,
            $this->lines($this->file('backend/.env')),
            'backend/.env has no line GEMINI_RECEIPT_MODEL='.self::RECEIPT_CHAIN,
        );
    }

    /** backend/.env keeps the recipe chain, the thinking levels and GEMINI_MODEL, and no unchecked model enters a task chain. */
    public function testTheEnvironmentFileKeepsTheOtherChainSettings(): void
    {
        $env = $this->env();

        self::assertSame('gemini-helium,gemini-3.6-flash', $env['GEMINI_RECIPE_MODEL'] ?? null);
        self::assertSame('medium', $env['GEMINI_RECIPE_THINKING'] ?? null);
        self::assertSame('low', $env['GEMINI_RECEIPT_THINKING'] ?? null);
        self::assertSame('gemini-3.6-flash,gemini-3.5-flash-lite', $env['GEMINI_MODEL'] ?? null);

        foreach (['GEMINI_RECIPE_MODEL', 'GEMINI_RECEIPT_MODEL'] as $name) {
            foreach (['gemini-4-hydrogen', 'gemini-3.8-flash'] as $excluded) {
                self::assertStringNotContainsString($excluded, $env[$name] ?? '', sprintf('%s must not contain %s.', $name, $excluded));
            }
        }
    }

    /** A generator built from the values of backend/.env lists both receipt models, and the factory builds two attempts in a fallback chain. */
    public function testTheChainBuiltFromTheEnvironmentFileHoldsTheTwoReceiptModels(): void
    {
        $gemini = $this->geminiFromEnv($this->clientByModel([]));

        self::assertSame(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], $gemini->models(GenerationTask::Receipts));

        $factory = $this->factory($gemini);
        $attempts = $factory->attempts(GenerationTask::Receipts);

        self::assertCount(2, $attempts);
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[0]);
        self::assertInstanceOf(GeminiRecipeGenerator::class, $attempts[1]);
        self::assertSame('gemini-3.6-flash', $attempts[0]->models(GenerationTask::Receipts)[0]);
        self::assertSame('gemini-3.5-flash-lite', $attempts[1]->models(GenerationTask::Receipts)[0]);
        self::assertInstanceOf(FallbackRecipeGenerator::class, $factory->forTask(GenerationTask::Receipts));
    }

    /** A 503 UNAVAILABLE from gemini-3.6-flash falls back on gemini-3.5-flash-lite, one request each, both at thinking level low. */
    public function testASaturatedFirstReceiptModelFallsBackOnTheSecond(): void
    {
        $gemini = $this->geminiFromEnv($this->clientByModel([
            'gemini-3.6-flash' => [503, ['error' => ['code' => 503, 'status' => 'UNAVAILABLE', 'message' => 'The model is overloaded.']]],
            'gemini-3.5-flash-lite' => [200, $this->text('{"items":[]}')],
        ]));

        $text = $this->factory($gemini)->forTask(GenerationTask::Receipts)->generate('sys', 'user', self::SCHEMA);

        self::assertSame('{"items":[]}', $text);
        self::assertCount(2, $this->requests);
        self::assertSame('gemini-3.6-flash', $this->requests[0]['model'] ?? null);
        self::assertSame('gemini-3.5-flash-lite', $this->requests[1]['model'] ?? null);
        self::assertSame('low', $this->requests[0]['generation_config']['thinking_level'] ?? null);
        self::assertSame('low', $this->requests[1]['generation_config']['thinking_level'] ?? null);
    }

    /** README.md shows the exact receipt chain line, in the hosting table too, and no line left on the single model. */
    public function testTheReadmeShowsTheReceiptChainWithItsBackup(): void
    {
        $lines = $this->lines($this->file('README.md'));

        self::assertContains('GEMINI_RECEIPT_MODEL='.self::RECEIPT_CHAIN, $lines);
        self::assertNotContains('GEMINI_RECEIPT_MODEL=gemini-3.5-flash-lite', $lines);

        $row = $this->tableRow($lines, '| `GEMINI_RECEIPT_MODEL` |');
        self::assertNotNull($row, 'README.md has no table row starting with "| `GEMINI_RECEIPT_MODEL` |".');
        self::assertStringContainsString(self::RECEIPT_CHAIN, $row);
    }

    /** The "Contrôle de chaîne" section of the README states the receipt chain, with its backup, for the tickets. */
    public function testTheChainCheckSectionStatesTheReceiptChain(): void
    {
        $section = $this->chainCheckSection();

        self::assertNotNull($section, 'README.md has no "#### Contrôle de chaîne" section.');
        self::assertStringContainsString('`'.self::RECEIPT_CHAIN.'` pour les tickets', $section);
    }

    /** Positive witnesses: every reader and fixture answers yes on what the repository already contains. */
    public function testTheReadersAndFixturesFindWhatAlreadyExists(): void
    {
        $env = $this->env();
        self::assertSame('gemini-helium,gemini-3.6-flash', $env['GEMINI_RECIPE_MODEL'] ?? null);
        self::assertContains('GEMINI_RECIPE_MODEL=gemini-helium,gemini-3.6-flash', $this->lines($this->file('backend/.env')));
        self::assertContains('GEMINI_RECIPE_MODEL=gemini-helium,gemini-3.6-flash', $this->lines($this->file('README.md')));

        $row = $this->tableRow($this->lines($this->file('README.md')), '| `GEMINI_RECIPE_MODEL` |');
        self::assertNotNull($row);
        self::assertStringContainsString('gemini-helium,gemini-3.6-flash', $row);

        $section = $this->chainCheckSection();
        self::assertNotNull($section);
        self::assertStringContainsString('Google renomme, retire et sature ses modèles sans prévenir', $section);
        self::assertStringContainsString('`gemini-helium,gemini-3.6-flash` pour les recettes', $section);
        self::assertStringNotContainsString('## ', $section);

        $generator = $this->geminiFromEnv($this->clientByModel(['gemini-helium' => [200, $this->text('{"ok":true}')]]));
        self::assertSame(['gemini-helium', 'gemini-3.6-flash'], $generator->models(GenerationTask::Recipes));
        $recipes = $this->factory($generator)->forTask(GenerationTask::Recipes);
        self::assertInstanceOf(FallbackRecipeGenerator::class, $recipes);
        self::assertSame('{"ok":true}', $recipes->generate('sys', 'user', self::SCHEMA));
        self::assertCount(1, $this->requests);
        self::assertSame('gemini-helium', $this->requests[0]['model'] ?? null);
        self::assertSame('medium', $this->requests[0]['generation_config']['thinking_level'] ?? null);
    }

    private function geminiFromEnv(MockHttpClient $http): GeminiRecipeGenerator
    {
        $env = $this->env();

        return new GeminiRecipeGenerator(
            $http,
            new NullLogger(),
            'test-key',
            $env['GEMINI_MODEL'] ?? '',
            recipeModel: $env['GEMINI_RECIPE_MODEL'] ?? '',
            receiptModel: $env['GEMINI_RECEIPT_MODEL'] ?? '',
            recipeThinking: $env['GEMINI_RECIPE_THINKING'] ?? '',
            receiptThinking: $env['GEMINI_RECEIPT_THINKING'] ?? '',
        );
    }

    private function factory(GeminiRecipeGenerator $gemini): RecipeGeneratorFactory
    {
        return new RecipeGeneratorFactory(
            $gemini,
            new ClaudeRecipeGenerator(new Client(apiKey: ''), new NullLogger(), 'medium', ''),
            new NullLogger(),
            'gemini',
            receiptProvider: '',
        );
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

    /** @return array<string, string> */
    private function env(): array
    {
        return (new Dotenv())->parse($this->file('backend/.env'));
    }

    /** @param list<string> $lines */
    private function tableRow(array $lines, string $prefix): ?string
    {
        foreach ($lines as $line) {
            if (str_starts_with($line, $prefix)) {
                return $line;
            }
        }

        return null;
    }

    /** The text of "#### Contrôle de chaîne" up to the next level 1-4 heading outside a code block, blanks collapsed. */
    private function chainCheckSection(): ?string
    {
        $section = null;
        $inCode = false;
        foreach ($this->lines($this->file('README.md')) as $line) {
            if (str_starts_with(ltrim($line), '```')) {
                $inCode = !$inCode;
            }
            if (null === $section) {
                if (!$inCode && str_starts_with($line, '#### Contrôle de chaîne')) {
                    $section = [];
                }

                continue;
            }
            if (!$inCode && 1 === preg_match('/^#{1,4} /', $line)) {
                break;
            }
            $section[] = $line;
        }

        if (null === $section) {
            return null;
        }

        return trim((string) preg_replace('/\s+/', ' ', implode("\n", $section)));
    }

    /** @return list<string> */
    private function lines(string $content): array
    {
        return preg_split('/\R/', $content) ?: [];
    }

    private function file(string $relativePath): string
    {
        $content = file_get_contents(dirname(__DIR__, 3).'/'.$relativePath);
        self::assertIsString($content, $relativePath);

        return $content;
    }
}
