<?php

declare(strict_types=1);

namespace App\Tests\Command;

use Anthropic\Client;
use App\Command\ModelChainCheckCommand;
use App\Service\Ai\ChainCheck\ChainCheckCases;
use App\Service\Ai\ChainCheck\JsonSchemaChecker;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\RecipeSuggestionService;
use GuzzleHttp\Client as GuzzleClient;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Middleware;
use GuzzleHttp\Psr7\Response as GuzzleResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Helper\Table;
use Symfony\Component\Console\Style\SymfonyStyle;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpClient\Exception\TimeoutException;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/**
 * La commande « contrôle de chaîne » (app:model-chain:check) : chaque modèle de
 * chaque chaîne essayé sur son cas d'essai, une ligne par tentative. Aucun appel
 * réel : Gemini repose sur un MockHttpClient, Claude sur un transport qui
 * échoue s'il est sollicité.
 */
class ModelChainCheckCommandTest extends KernelTestCase
{
    private const SECRET = 'AIza-test-secret';

    private const COLUMNS = ['Rang', 'Fournisseur', 'Modèle', 'Réflexion', 'Résultat', 'Durée (s)', 'Schéma', 'Cause'];

    private const CLAUDE_MODEL = 'claude-test-model';

    private const RECIPES_OK = '{"recipes":[]}';

    private const RECEIPT_OK = '{"store":"Test","receiptDate":"2026-01-01","total":1.2,"lines":[{"rawLabel":"LAIT","expandedName":"lait","isFood":true,"quantity":1,"packageQuantity":1,"packageUnit":"l","lineTotal":1.2}]}';

    private const CLAUDE_MESSAGE = '{"id":"msg_test","type":"message","role":"assistant","model":"claude-test-model","content":[{"type":"text","text":"{}"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}';

    private const BAD_REQUEST = ['error' => ['code' => 400, 'status' => 'INVALID_ARGUMENT', 'message' => 'Invalid value for thinking_level.']];

    /** @var list<array<string, mixed>> JSON bodies sent to Gemini, in order. */
    private array $requests = [];

    /** @var list<array<string, mixed>> Requests that reached the Claude transport. */
    private array $claudeHistory = [];

    // --- registration --------------------------------------------------------

    public function testTheKernelConsoleFindsTheCommandAndABogusTaskExitsWithTwo(): void
    {
        $application = new Application(self::bootKernel());
        $application->setAutoExit(false);

        $command = $application->find('app:model-chain:check');
        self::assertInstanceOf(ModelChainCheckCommand::class, $command);
        self::assertTrue($command->getDefinition()->hasOption('task'), 'The command must take a --task option.');

        $tester = new CommandTester($command);
        $tester->execute(['--task' => 'bogus']);

        self::assertSame(Command::INVALID, $tester->getStatusCode());
        self::assertStringContainsString('--task attend recipes ou receipts', $tester->getDisplay());
    }

    public function testABogusTaskSendsNoRequestAndExitsWithTwo(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute(['--task' => 'bogus']);

        self::assertSame(Command::INVALID, $tester->getStatusCode());
        self::assertStringContainsString('--task attend recipes ou receipts', $tester->getDisplay());
        self::assertSame([], $this->requests);
        self::assertSame([], $this->claudeHistory);
    }

    // --- the requests --------------------------------------------------------

    public function testWithoutOptionEachModelIsQueriedOnceInOrderEvenAfterAnAnswer(): void
    {
        $cases = $this->cases();
        $tester = new CommandTester($this->command());

        $tester->execute([]);

        self::assertSame(['gemini-r1', 'gemini-r2', 'gemini-t1'], array_column($this->requests, 'model'));
        self::assertSame([], $this->claudeHistory, 'The Claude attempt has no key: it must send nothing.');

        $recipeCase = $cases->recipeCase();
        foreach ([0, 1] as $index) {
            self::assertSame($recipeCase->systemPrompt, $this->requests[$index]['system_instruction']);
            self::assertSame($recipeCase->userPayload, $this->requests[$index]['input']);
            self::assertSame('medium', $this->requests[$index]['generation_config']['thinking_level'] ?? null);
        }

        $receiptCase = $cases->receiptCase();
        self::assertNotSame([], $receiptCase->images);
        self::assertSame($receiptCase->systemPrompt, $this->requests[2]['system_instruction']);
        self::assertSame('low', $this->requests[2]['generation_config']['thinking_level'] ?? null);
        self::assertSame([
            ['type' => 'text', 'text' => $receiptCase->userPayload],
            ['type' => 'image', 'data' => $receiptCase->images[0]['data'], 'mime_type' => $receiptCase->images[0]['mediaType']],
        ], $this->requests[2]['input']);
    }

    public function testTaskRecipesQueriesOnlyTheRecipesChain(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute(['--task' => 'recipes']);

        self::assertSame(['gemini-r1', 'gemini-r2'], array_column($this->requests, 'model'));
        self::assertSame(['Recettes'], array_keys(self::blocks($tester->getDisplay())));
    }

    public function testTaskReceiptsQueriesOnlyTheReceiptsChain(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute(['--task' => 'receipts']);

        self::assertSame(['gemini-t1'], array_column($this->requests, 'model'));
        self::assertSame(['Tickets'], array_keys(self::blocks($tester->getDisplay())));
    }

    // --- the table -----------------------------------------------------------

    public function testTheOutputHasARecipesBlockThenAReceiptsBlockWithOneRowPerAttempt(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute([]);
        $blocks = self::blocks($tester->getDisplay());

        self::assertSame(['Recettes', 'Tickets'], array_keys($blocks));
        foreach ($blocks as $title => $block) {
            self::assertSame(self::COLUMNS, $block['header'], sprintf('Columns of the « %s » block.', $title));
            foreach ($block['rows'] as $row) {
                self::assertMatchesRegularExpression('/^\d+$/', $row['Rang'], sprintf('Every attempt of « %s » fits on one line.', $title));
            }
        }

        self::assertSame(['1', '2', '3'], array_column($blocks['Recettes']['rows'], 'Rang'));
        self::assertSame(['gemini-r1', 'gemini-r2', self::CLAUDE_MODEL], array_column($blocks['Recettes']['rows'], 'Modèle'));
        self::assertSame(['1', '2'], array_column($blocks['Tickets']['rows'], 'Rang'));
        self::assertSame(['gemini-t1', self::CLAUDE_MODEL], array_column($blocks['Tickets']['rows'], 'Modèle'));
    }

    public function testAnAnsweredRowShowsItsDurationWithOneDecimalAndAComma(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute([]);

        foreach (['gemini-r1' => 'Recettes', 'gemini-r2' => 'Recettes', 'gemini-t1' => 'Tickets'] as $model => $title) {
            self::assertMatchesRegularExpression('/^\d+,\d$/', self::row($tester->getDisplay(), $title, $model)['Durée (s)'], $model);
        }
    }

    // --- the answers ---------------------------------------------------------

    /** @return iterable<string, array{string}> */
    public static function conformingRecipeAnswers(): iterable
    {
        yield 'plain JSON' => [self::RECIPES_OK];
        yield 'inside a json fence' => ["```json\n".self::RECIPES_OK."\n```"];
    }

    #[DataProvider('conformingRecipeAnswers')]
    public function testAConformingAnswerIsReportedAsAnsweredAndConforming(string $answer): void
    {
        $tester = new CommandTester($this->command(['gemini-r1' => [[200, $this->text($answer)]]]));

        $tester->execute(['--task' => 'recipes']);
        $row = self::row($tester->getDisplay(), 'Recettes', 'gemini-r1');

        self::assertSame('a répondu', $row['Résultat']);
        self::assertSame('conforme', $row['Schéma']);
        self::assertSame('—', $row['Cause']);
    }

    public function testAConformingReceiptInsideAFenceIsConforming(): void
    {
        $tester = new CommandTester($this->command(['gemini-t1' => [[200, $this->text("```json\n".self::RECEIPT_OK."\n```")]]]));

        $tester->execute(['--task' => 'receipts']);
        $row = self::row($tester->getDisplay(), 'Tickets', 'gemini-t1');

        self::assertSame('a répondu', $row['Résultat']);
        self::assertSame('conforme', $row['Schéma']);
        self::assertSame('—', $row['Cause']);
    }

    public function testAnAnswerMissingARequiredPropertyIsNotConforming(): void
    {
        $tester = new CommandTester($this->command([
            'gemini-r1' => [[200, $this->text('{}')]],
            'gemini-t1' => [[200, $this->text('{"store":"Test","receiptDate":"2026-01-01","lines":[]}')]],
        ]));

        $tester->execute([]);
        $display = $tester->getDisplay();

        foreach (['gemini-r1' => 'Recettes', 'gemini-t1' => 'Tickets'] as $model => $title) {
            $row = self::row($display, $title, $model);
            self::assertSame('a répondu', $row['Résultat'], $model);
            self::assertStringStartsWith('non conforme', $row['Schéma'], $model);
        }
    }

    public function testAnAnswerThatIsNotJsonIsUnreadable(): void
    {
        $tester = new CommandTester($this->command(['gemini-r1' => [[200, $this->text('Voici trois idées de recettes pour ce soir.')]]]));

        $tester->execute(['--task' => 'recipes']);
        $row = self::row($tester->getDisplay(), 'Recettes', 'gemini-r1');

        self::assertSame('a répondu', $row['Résultat']);
        self::assertSame('non conforme : JSON illisible', $row['Schéma']);
    }

    // --- the refusals --------------------------------------------------------

    /** @return iterable<string, array{array{int, array<string, mixed>}|\Throwable, string, ?string}> */
    public static function refusals(): iterable
    {
        yield '429 quota' => [[429, ['error' => ['code' => 429, 'status' => 'RESOURCE_EXHAUSTED', 'message' => 'You exceeded your current quota.']]], 'quota', 'HTTP 429'];
        yield '404 unknown model' => [[404, ['error' => ['code' => 404, 'status' => 'NOT_FOUND', 'message' => 'models/gemini-r1 is not found.']]], 'modèle inconnu', null];
        yield 'timeout' => [new TimeoutException('Idle timeout reached for "https://generativelanguage.googleapis.com/".'), 'délai dépassé', null];
        yield '403 invalid key' => [[403, ['error' => ['code' => 403, 'status' => 'PERMISSION_DENIED', 'message' => 'The caller does not have permission.']]], 'clé refusée', null];
    }

    /** @param array{int, array<string, mixed>}|\Throwable $response */
    #[DataProvider('refusals')]
    public function testARefusalIsReportedWithItsExactCause(array|\Throwable $response, string $causeStart, ?string $causeContains): void
    {
        $tester = new CommandTester($this->command(['gemini-r1' => [$response]]));

        $tester->execute(['--task' => 'recipes']);
        $row = self::row($tester->getDisplay(), 'Recettes', 'gemini-r1');

        self::assertSame('refusé', $row['Résultat']);
        self::assertStringStartsWith($causeStart, $row['Cause']);
        if (null !== $causeContains) {
            self::assertStringContainsString($causeContains, $row['Cause']);
        }
    }

    // --- the thinking level --------------------------------------------------

    /** @return iterable<string, array{string, string, string, string}> */
    public static function refusedLevels(): iterable
    {
        yield 'recipes' => ['Recettes', 'gemini-r1', 'recipes', 'medium'];
        yield 'receipts' => ['Tickets', 'gemini-t1', 'receipts', 'low'];
    }

    #[DataProvider('refusedLevels')]
    public function testARefusedThinkingLevelIsReplayedOnceAndReported(string $title, string $model, string $task, string $level): void
    {
        $answer = 'receipts' === $task ? self::RECEIPT_OK : self::RECIPES_OK;
        $tester = new CommandTester($this->command([$model => [[400, self::BAD_REQUEST], [200, $this->text($answer)]]]));

        $tester->execute(['--task' => $task]);
        $row = self::row($tester->getDisplay(), $title, $model);

        self::assertSame(2, count(array_filter($this->requests, static fn (array $body): bool => $model === $body['model'])));
        self::assertSame('a répondu', $row['Résultat']);
        self::assertSame('conforme', $row['Schéma']);
        self::assertStringStartsWith('paramètre refusé', $row['Cause']);
        self::assertStringContainsString($level, $row['Cause']);
        self::assertSame($level, $row['Réflexion']);
    }

    public function testTheThinkingColumnShowsTheSentLevelOrADashWithoutLevel(): void
    {
        $tester = new CommandTester($this->command());
        $tester->execute([]);
        $display = $tester->getDisplay();

        self::assertSame('medium', self::row($display, 'Recettes', 'gemini-r1')['Réflexion']);
        self::assertSame('low', self::row($display, 'Tickets', 'gemini-t1')['Réflexion']);

        $this->requests = [];
        $bare = new CommandTester($this->command(recipeThinking: '', receiptThinking: ''));
        $bare->execute([]);
        $display = $bare->getDisplay();

        self::assertSame('—', self::row($display, 'Recettes', 'gemini-r1')['Réflexion']);
        self::assertSame('—', self::row($display, 'Tickets', 'gemini-t1')['Réflexion']);
        foreach ($this->requests as $body) {
            self::assertArrayNotHasKey('generation_config', $body);
        }
    }

    // --- Claude, without a key -----------------------------------------------

    public function testTheClaudeAttemptWithoutAKeyIsListedButNotCalled(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute([]);
        $display = $tester->getDisplay();

        foreach (['Recettes', 'Tickets'] as $title) {
            $row = self::row($display, $title, self::CLAUDE_MODEL);
            self::assertStringContainsString('Claude', $row['Fournisseur']);
            self::assertSame('non appelé', $row['Résultat']);
            self::assertStringContainsString('ANTHROPIC_API_KEY', $row['Cause']);
        }
        self::assertSame([], $this->claudeHistory);
        self::assertNotContains(self::CLAUDE_MODEL, array_column($this->requests, 'model'));
    }

    // --- the exit code and the last line -------------------------------------

    public function testItSucceedsWhenEveryCalledAttemptAnsweredAConformingJson(): void
    {
        $tester = new CommandTester($this->command());

        $tester->execute([]);

        self::assertSame(Command::SUCCESS, $tester->getStatusCode());
        self::assertStringContainsString('Contrôle terminé : 3 modèle(s) conforme(s) sur 3 appelé(s).', self::lastLine($tester->getDisplay()));
    }

    public function testItFailsWhenACalledAttemptWasRefused(): void
    {
        $tester = new CommandTester($this->command(['gemini-r1' => [[429, ['error' => ['code' => 429, 'status' => 'RESOURCE_EXHAUSTED', 'message' => 'Quota.']]]]]));

        $tester->execute([]);

        self::assertSame(Command::FAILURE, $tester->getStatusCode());
        self::assertStringContainsString('Contrôle terminé : 2 modèle(s) conforme(s) sur 3 appelé(s).', self::lastLine($tester->getDisplay()));
    }

    public function testItFailsWhenACalledAttemptAnsweredANonConformingJson(): void
    {
        $tester = new CommandTester($this->command(['gemini-t1' => [[200, $this->text('{}')]]]));

        $tester->execute([]);

        self::assertSame(Command::FAILURE, $tester->getStatusCode());
        self::assertStringContainsString('Contrôle terminé : 2 modèle(s) conforme(s) sur 3 appelé(s).', self::lastLine($tester->getDisplay()));
    }

    public function testItFailsWithoutAnyCalledAttemptWhenTheGeminiKeyIsMissing(): void
    {
        $tester = new CommandTester($this->command(apiKey: ''));

        $tester->execute([]);
        $display = $tester->getDisplay();

        self::assertSame(Command::FAILURE, $tester->getStatusCode());
        self::assertSame([], $this->requests);
        self::assertSame([], $this->claudeHistory);
        foreach (['gemini-r1' => 'Recettes', 'gemini-r2' => 'Recettes', 'gemini-t1' => 'Tickets'] as $model => $title) {
            $row = self::row($display, $title, $model);
            self::assertSame('non appelé', $row['Résultat'], $model);
            self::assertStringContainsString('GEMINI_API_KEY', $row['Cause'], $model);
        }
        self::assertStringContainsString('Contrôle terminé : 0 modèle(s) conforme(s) sur 0 appelé(s).', self::lastLine($display));
    }

    // --- the key ---------------------------------------------------------------

    public function testTheApiKeyAppearsNowhereInTheOutput(): void
    {
        $healthy = new CommandTester($this->command());
        $healthy->execute([]);

        $refused = new CommandTester($this->command(['gemini-r1' => [[403, ['error' => ['code' => 403, 'status' => 'PERMISSION_DENIED', 'message' => 'Denied.']]]]]));
        $refused->execute([]);

        self::assertStringContainsString('gemini-r1', $healthy->getDisplay());
        self::assertStringNotContainsString(self::SECRET, $healthy->getDisplay());
        self::assertStringNotContainsString(self::SECRET, $refused->getDisplay());
    }

    // --- witnesses: each helper answers yes on what already exists -----------

    public function testWitnessTheKernelConsoleFindsAnExistingCommand(): void
    {
        $application = new Application(self::bootKernel());

        self::assertSame('app:config:check', $application->find('app:config:check')->getName());
    }

    public function testWitnessTheTableReaderReadsATableRenderedByTheConsole(): void
    {
        $output = new BufferedOutput();
        $io = new SymfonyStyle(new ArrayInput([]), $output);
        $io->title('Recettes');
        $io->table(self::COLUMNS, [['1', 'Google Gemini', 'gemini-x', 'low', 'a répondu', '0,3', 'conforme', '—']]);
        $io->title('Tickets');
        $io->table(self::COLUMNS, [['1', 'Google Gemini', 'gemini-y', '—', 'refusé', '1,0', '—', 'quota — HTTP 429']]);

        $blocks = self::blocks($output->fetch());

        self::assertSame(['Recettes', 'Tickets'], array_keys($blocks));
        self::assertSame(self::COLUMNS, $blocks['Recettes']['header']);
        self::assertSame('conforme', self::rowOf($blocks, 'Recettes', 'gemini-x')['Schéma']);
        self::assertSame('quota — HTTP 429', self::rowOf($blocks, 'Tickets', 'gemini-y')['Cause']);
    }

    public function testWitnessTheTableReaderAlsoReadsABoxedTable(): void
    {
        $output = new BufferedOutput();
        $output->writeln('Recettes');
        $table = new Table($output);
        $table->setHeaders(self::COLUMNS)->setRows([['1', 'Google Gemini', 'gemini-x', 'medium', 'refusé', '2,5', '—', 'modèle inconnu — HTTP 404']]);
        $table->render();

        $blocks = self::blocks($output->fetch());

        self::assertSame(self::COLUMNS, $blocks['Recettes']['header']);
        self::assertSame('modèle inconnu — HTTP 404', self::rowOf($blocks, 'Recettes', 'gemini-x')['Cause']);
        self::assertSame('2,5', self::rowOf($blocks, 'Recettes', 'gemini-x')['Durée (s)']);
    }

    public function testWitnessTheRequestRecorderSeesAGeminiCall(): void
    {
        $gemini = new GeminiRecipeGenerator($this->client([]), new NullLogger(), self::SECRET, 'gemini-r1');

        $gemini->generate('sys', 'user', ['type' => 'object']);

        self::assertSame(['gemini-r1'], array_column($this->requests, 'model'));
    }

    public function testWitnessTheClaudeTransportRecorderSeesARequest(): void
    {
        $claude = $this->claude('sk-test');

        try {
            $claude->generate('sys', 'user', ['type' => 'object']);
        } catch (\Throwable) {
            // The transport has no scripted answer: only the recorded request matters.
        }

        self::assertNotSame([], $this->claudeHistory);
    }

    // --- helpers -------------------------------------------------------------

    /**
     * The command, built as the contract describes it: a Gemini attempt on a
     * MockHttpClient, no Claude key, RECIPE_PROVIDER « gemini,claude ».
     *
     * @param array<string, list<array{int, array<string, mixed>}|\Throwable>> $script scripted answers per Gemini model, in call order
     */
    private function command(
        array $script = [],
        string $apiKey = self::SECRET,
        string $recipeThinking = 'medium',
        string $receiptThinking = 'low',
    ): ModelChainCheckCommand {
        self::assertTrue(class_exists(ModelChainCheckCommand::class), 'The class App\Command\ModelChainCheckCommand does not exist.');

        $gemini = new GeminiRecipeGenerator(
            $this->client($script),
            new NullLogger(),
            $apiKey,
            'gemini-unused',
            recipeModel: 'gemini-r1,gemini-r2',
            receiptModel: 'gemini-t1',
            recipeThinking: $recipeThinking,
            receiptThinking: $receiptThinking,
        );
        $factory = new RecipeGeneratorFactory($gemini, $this->claude(''), new NullLogger(), 'gemini,claude');

        return new ModelChainCheckCommand($factory, $this->cases(), new JsonSchemaChecker());
    }

    private function cases(): ChainCheckCases
    {
        self::bootKernel();
        $recipes = static::getContainer()->get(RecipeSuggestionService::class);
        self::assertInstanceOf(RecipeSuggestionService::class, $recipes);

        return new ChainCheckCases($recipes, dirname(__DIR__, 2));
    }

    private function claude(string $apiKey): ClaudeRecipeGenerator
    {
        // One valid answer, so that a request sent here is recorded rather than lost.
        $stack = HandlerStack::create(new MockHandler([
            new GuzzleResponse(200, ['Content-Type' => 'application/json'], self::CLAUDE_MESSAGE),
        ]));
        $stack->push(Middleware::history($this->claudeHistory));

        return new ClaudeRecipeGenerator(
            new Client(apiKey: $apiKey, requestOptions: ['transporter' => new GuzzleClient(['handler' => $stack])]),
            new NullLogger(),
            'medium',
            $apiKey,
            self::CLAUDE_MODEL,
        );
    }

    /**
     * Answers each Gemini request with the next scripted answer of its model
     * (a conforming JSON for its task once the script is empty), recording its body.
     *
     * @param array<string, list<array{int, array<string, mixed>}|\Throwable>> $script
     */
    private function client(array $script): MockHttpClient
    {
        return new MockHttpClient(function (string $method, string $url, array $options) use (&$script): MockResponse {
            $body = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            $this->requests[] = $body;
            $model = (string) ($body['model'] ?? '');

            $queue = $script[$model] ?? [];
            $next = array_shift($queue);
            $script[$model] = $queue;
            if ($next instanceof \Throwable) {
                throw $next;
            }

            [$status, $payload] = $next ?? [200, $this->text('gemini-t1' === $model ? self::RECEIPT_OK : self::RECIPES_OK)];

            return new MockResponse(
                json_encode($payload, \JSON_THROW_ON_ERROR),
                ['http_code' => $status, 'response_headers' => ['content-type' => 'application/json']],
            );
        });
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

    /**
     * The tables of a display: for each block title, its header and its rows
     * keyed by column.
     *
     * @return array<string, array{header: ?list<string>, rows: list<array<string, string>>}>
     */
    private static function blocks(string $display): array
    {
        $blocks = [];
        $current = null;
        $spans = [];
        $separators = 0;

        foreach (preg_split('/\R/', $display) ?: [] as $line) {
            if (1 === preg_match('/^[^\p{L}\p{N}|]*(Recettes|Tickets)[^\p{L}\p{N}|]*$/u', trim($line), $title)) {
                $current = $title[1];
                $blocks[$current] = ['header' => null, 'rows' => []];
                $spans = [];
                $separators = 0;

                continue;
            }

            if (null === $current) {
                continue;
            }

            // A table border (a run of dashes per column, whatever the style of the
            // table): it gives the position of each column. A lone run of dashes
            // is a title underline, not a border.
            if (1 === preg_match('/^[\s+\-]*-[\s+\-]*$/', $line) && preg_match_all('/-+/', $line, $runs, \PREG_OFFSET_CAPTURE) >= 2) {
                if ([] === $spans) {
                    $spans = array_map(static fn (array $run): array => [$run[1], strlen($run[0])], $runs[0]);
                }
                ++$separators;

                continue;
            }

            // Only the lines between the table's borders are cells: the header, then the rows.
            if ([] === $spans || '' === trim($line) || $separators >= 3) {
                continue;
            }

            $cells = array_map(static fn (array $span): string => trim(mb_substr($line, $span[0], $span[1])), $spans);

            if (1 === $separators) {
                $blocks[$current]['header'] = $cells;

                continue;
            }

            $blocks[$current]['rows'][] = array_combine($blocks[$current]['header'] ?? array_keys($cells), $cells);
        }

        return $blocks;
    }

    /** @return array<string, string> */
    private static function row(string $display, string $title, string $model): array
    {
        return self::rowOf(self::blocks($display), $title, $model);
    }

    /**
     * @param array<string, array{header: ?list<string>, rows: list<array<string, string>>}> $blocks
     *
     * @return array<string, string>
     */
    private static function rowOf(array $blocks, string $title, string $model): array
    {
        self::assertArrayHasKey($title, $blocks, sprintf('The output has no « %s » block.', $title));

        foreach ($blocks[$title]['rows'] as $row) {
            if (($row['Modèle'] ?? null) === $model) {
                return $row;
            }
        }

        self::fail(sprintf('The « %s » block has no row for the model « %s ».', $title, $model));
    }

    private static function lastLine(string $display): string
    {
        $lines = array_values(array_filter(
            array_map(trim(...), preg_split('/\R/', $display) ?: []),
            static fn (string $line): bool => '' !== $line,
        ));

        return $lines[array_key_last($lines)] ?? '';
    }
}
