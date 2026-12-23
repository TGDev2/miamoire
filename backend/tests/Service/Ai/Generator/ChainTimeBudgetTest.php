<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\Generator;

use Anthropic\Client;
use App\EventListener\ApiExceptionListener;
use App\Service\Ai\Generator\ChainClock;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\FallbackRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\GenerationTask;
use App\Service\Ai\Generator\ModelFailure;
use App\Service\Ai\Generator\ModelTimeBudget;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorInterface;
use App\Service\Ai\Generator\RecipeGeneratorRejectedException;
use App\Service\Ai\Generator\RecipeGeneratorUnavailableException;
use App\Service\Ai\Generator\SystemChainClock;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpClient\Exception\TimeoutException;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;

/**
 * La chaîne de modèles a un délai par tentative et un budget total : un essai
 * n'est lancé que s'il peut aboutir dans le budget. Le temps est simulé par une
 * horloge factice, jamais attendu.
 */
final class ChainTimeBudgetTest extends KernelTestCase
{
    private const SCHEMA = ['type' => 'object', 'properties' => ['recipes' => ['type' => 'array']]];

    private const UNREACHABLE = 'Le service de recettes ne répond pas. Réessayez dans un instant.';

    private const SATURATED = 'Gemini est momentanément indisponible (503).';

    private const SAVED_RECIPES_HINT = 'Vos recettes enregistrées restent accessibles.';

    private const ONE_SKIPPED = 'Le temps de réponse est écoulé avant l\'option de secours suivante.';

    /** Corps d'un 400 qui ne nomme pas un modèle inconnu. */
    private const BAD_REQUEST = ['error' => [
        'code' => 400,
        'status' => 'INVALID_ARGUMENT',
        'message' => 'Invalid value for thinking_level.',
    ]];

    private const UNAVAILABLE = ['error' => [
        'code' => 503,
        'status' => 'UNAVAILABLE',
        'message' => 'The model is overloaded. Please try again later.',
    ]];

    /** @var list<array{timeout: mixed, max_duration: mixed, body: array<string, mixed>}> every request sent, in order */
    private array $sent = [];

    // --- ModelTimeBudget -------------------------------------------------------

    /** Des réglages vides ou blancs donnent 45 s et 90 s, sans aucun avertissement. */
    public function testEmptySettingsGiveTheDefaultsWithoutAnyWarning(): void
    {
        $budget = new ModelTimeBudget();
        self::assertEqualsWithDelta(45.0, $budget->attemptSeconds(), 0.001);
        self::assertEqualsWithDelta(90.0, $budget->chainSeconds(), 0.001);

        $spy = $this->spy();
        $blank = new ModelTimeBudget('', '  ', $spy);
        self::assertEqualsWithDelta(45.0, $blank->attemptSeconds(), 0.001);
        self::assertEqualsWithDelta(90.0, $blank->chainSeconds(), 0.001);
        self::assertSame([], $this->warnings($spy), 'Blank settings must not log any warning.');
    }

    /** Des réglages valides sont lus tels quels, décimaux compris. */
    public function testValidSettingsAreRead(): void
    {
        $budget = new ModelTimeBudget('30', '60');
        self::assertEqualsWithDelta(30.0, $budget->attemptSeconds(), 0.001);
        self::assertEqualsWithDelta(60.0, $budget->chainSeconds(), 0.001);

        self::assertEqualsWithDelta(12.5, (new ModelTimeBudget('12.5', '90'))->attemptSeconds(), 0.001);
    }

    /** @return iterable<string, array{string}> */
    public static function invalidAttemptTimeouts(): iterable
    {
        yield 'not a number' => ['abc'];
        yield 'zero' => ['0'];
        yield 'negative' => ['-5'];
    }

    /** Un délai par tentative invalide retombe sur 45 s avec un avertissement qui nomme MODEL_ATTEMPT_TIMEOUT. */
    #[DataProvider('invalidAttemptTimeouts')]
    public function testAnInvalidAttemptTimeoutFallsBackOnTheDefaultWithOneWarning(string $value): void
    {
        $spy = $this->spy();
        $budget = new ModelTimeBudget($value, '90', $spy);

        self::assertEqualsWithDelta(45.0, $budget->attemptSeconds(), 0.001);

        $warnings = $this->warnings($spy);
        self::assertCount(1, $warnings, sprintf('MODEL_ATTEMPT_TIMEOUT=%s must log exactly one warning.', $value));
        self::assertSame('MODEL_ATTEMPT_TIMEOUT', $warnings[0][2]['variable'] ?? null);
    }

    /** Un budget total invalide retombe sur 90 s avec un avertissement qui nomme MODEL_CHAIN_BUDGET. */
    public function testAnInvalidChainBudgetFallsBackOnTheDefaultWithAWarning(): void
    {
        $spy = $this->spy();
        $budget = new ModelTimeBudget('45', 'abc', $spy);

        self::assertEqualsWithDelta(90.0, $budget->chainSeconds(), 0.001);
        self::assertTrue(
            $this->hasWarning($spy, static fn (array $context): bool => 'MODEL_CHAIN_BUDGET' === ($context['variable'] ?? null)),
            'MODEL_CHAIN_BUDGET=abc must log a warning naming MODEL_CHAIN_BUDGET.',
        );
    }

    /** Un délai par tentative plus long que le budget total est ramené au budget, avec un avertissement. */
    public function testAnAttemptTimeoutAboveTheChainBudgetIsCappedWithAWarning(): void
    {
        $spy = $this->spy();
        $budget = new ModelTimeBudget('100', '60', $spy);

        self::assertEqualsWithDelta(60.0, $budget->attemptSeconds(), 0.001);
        self::assertEqualsWithDelta(60.0, $budget->chainSeconds(), 0.001);
        self::assertNotSame([], $this->warnings($spy), 'Capping the attempt timeout must log a warning.');
    }

    // --- SystemChainClock --------------------------------------------------------

    /** L'horloge du système est une ChainClock monotone qui rend des secondes en float. */
    public function testTheSystemClockIsAMonotonicChainClock(): void
    {
        $clock = new SystemChainClock();
        self::assertInstanceOf(ChainClock::class, $clock);

        $first = $clock->now();
        $second = $clock->now();

        self::assertIsFloat($first);
        self::assertIsFloat($second);
        self::assertGreaterThanOrEqual($first, $second);
    }

    // --- Une tentative Gemini --------------------------------------------------------

    /** Une tentative Gemini envoie son délai comme timeout et max_duration de la requête. */
    public function testAGeminiAttemptSendsItsTimeoutAsTimeoutAndMaxDuration(): void
    {
        $clock = $this->clock();
        $this->gemini($this->answering($clock), new ModelTimeBudget('20', '90'), $clock)->generate('sys', 'user', self::SCHEMA);

        self::assertCount(1, $this->sent);
        self::assertEqualsWithDelta(20.0, $this->sent[0]['timeout'], 0.001);
        self::assertEqualsWithDelta(20.0, $this->sent[0]['max_duration'], 0.001);

        $this->sent = [];
        $this->gemini($this->answering($clock), new ModelTimeBudget(), $clock)->generate('sys', 'user', self::SCHEMA);

        self::assertCount(1, $this->sent);
        self::assertEqualsWithDelta(45.0, $this->sent[0]['timeout'], 0.001);
        self::assertEqualsWithDelta(45.0, $this->sent[0]['max_duration'], 0.001);
    }

    /** withModel() garde le budget et l'horloge de la tentative d'origine. */
    public function testWithModelKeepsTheTimeBudgetAndTheClock(): void
    {
        $clock = $this->clock();
        $this->gemini($this->answering($clock), new ModelTimeBudget('20', '90'), $clock)
            ->withModel('gemini-b')
            ->generate('sys', 'user', self::SCHEMA);

        self::assertCount(1, $this->sent);
        self::assertSame('gemini-b', $this->sent[0]['body']['model'] ?? null);
        self::assertEqualsWithDelta(20.0, $this->sent[0]['timeout'], 0.001);
        self::assertEqualsWithDelta(20.0, $this->sent[0]['max_duration'], 0.001);

        // The same clock: the 15 s spent on the refused request are taken from the replay.
        $this->sent = [];
        $clock = $this->clock();
        $this->gemini($this->sequence($clock, [[15, [400, self::BAD_REQUEST]], [0, [200, self::text('{}')]]]), new ModelTimeBudget('20', '90'), $clock)
            ->withThinkingLevel('low')
            ->withModel('gemini-b')
            ->generate('sys', 'user', self::SCHEMA);

        self::assertCount(2, $this->sent);
        self::assertEqualsWithDelta(5.0, $this->sent[1]['timeout'], 0.001);
        self::assertEqualsWithDelta(5.0, $this->sent[1]['max_duration'], 0.001);
    }

    /** La requête rejouée sans niveau de réflexion n'a que le temps qui reste à la tentative. */
    public function testTheReplayedRequestGetsOnlyTheTimeLeft(): void
    {
        $clock = $this->clock();
        $this->gemini($this->sequence($clock, [[15, [400, self::BAD_REQUEST]], [0, [200, self::text('{}')]]]), new ModelTimeBudget('45', '90'), $clock)
            ->withThinkingLevel('low')
            ->generate('sys', 'user', self::SCHEMA);

        self::assertCount(2, $this->sent);
        self::assertArrayNotHasKey('generation_config', $this->sent[1]['body'], 'The replayed request must go without generation_config.');
        self::assertEqualsWithDelta(30.0, $this->sent[1]['timeout'], 0.001);
        self::assertEqualsWithDelta(30.0, $this->sent[1]['max_duration'], 0.001);
    }

    /** @return iterable<string, array{int}> */
    public static function exhaustingRefusals(): iterable
    {
        yield 'exactly the attempt timeout' => [45];
        yield 'beyond the attempt timeout' => [60];
    }

    /** Une fois le délai de la tentative écoulé, aucune requête n'est rejouée : c'est un délai dépassé. */
    #[DataProvider('exhaustingRefusals')]
    public function testNoReplayIsSentOnceTheAttemptTimeIsUp(int $seconds): void
    {
        $clock = $this->clock();
        $gemini = $this->gemini($this->sequence($clock, [[$seconds, [400, self::BAD_REQUEST]], [0, [200, self::text('{}')]]]), new ModelTimeBudget('45', '90'), $clock)
            ->withThinkingLevel('low');

        $failure = $this->failureOf($gemini);

        self::assertCount(1, $this->sent, 'No second request may leave once the attempt time is up.');
        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $failure);
        self::assertSame(ModelFailure::Timeout, $failure->failure());
    }

    // --- La chaîne -------------------------------------------------------------------

    /** Une tentative qui ne pourrait plus finir dans le budget n'est pas lancée, et le message le dit. */
    public function testAnAttemptThatCannotFinishInTheBudgetIsNotStarted(): void
    {
        $clock = $this->clock();
        $third = $this->attempt($clock, 0, '{}');
        $chain = $this->chain(new ModelTimeBudget('45', '90'), $clock, [
            $this->attempt($clock, 1, new RecipeGeneratorUnavailableException(self::SATURATED, ModelFailure::Unavailable)),
            $this->attempt($clock, 45, new RecipeGeneratorUnavailableException(self::UNREACHABLE, ModelFailure::Timeout)),
            $third,
        ]);

        $failure = $this->failureOf($chain);

        self::assertSame(0, $third->calls, 'The third attempt could not finish in the budget: it must not start.');
        self::assertEqualsWithDelta(46.0, $clock->now(), 0.001);
        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $failure);
        self::assertSame(
            self::UNREACHABLE.' L\'option de secours a échoué elle aussi. '.self::ONE_SKIPPED.' '.self::SAVED_RECIPES_HINT,
            $failure->getMessage(),
        );
    }

    /** Une tentative qui finit pile sur le budget part ; les suivantes, hors budget, sont comptées dans le message. */
    public function testAnAttemptEndingExactlyOnTheBudgetStillStarts(): void
    {
        $clock = $this->clock();
        $second = $this->attempt($clock, 1, new RecipeGeneratorUnavailableException('Saturé.'));
        $third = $this->attempt($clock, 0, '{}');
        $fourth = $this->attempt($clock, 0, '{}');
        $chain = $this->chain(new ModelTimeBudget('45', '90'), $clock, [
            $this->attempt($clock, 45, new RecipeGeneratorUnavailableException(self::UNREACHABLE, ModelFailure::Timeout)),
            $second,
            $third,
            $fourth,
        ]);

        $failure = $this->failureOf($chain);

        self::assertSame(1, $second->calls, '45 s spent + 45 s for the next attempt = 90 s: it must start.');
        self::assertSame(0, $third->calls);
        self::assertSame(0, $fourth->calls);
        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $failure);
        self::assertSame(
            'Saturé. L\'option de secours a échoué elle aussi. Le temps de réponse est écoulé avant les 2 options de secours suivantes. '.self::SAVED_RECIPES_HINT,
            $failure->getMessage(),
        );
    }

    /** Sans arrêt par le budget, le message et le parcours de la chaîne ne changent pas. */
    public function testWithoutABudgetStopTheMessageIsUnchanged(): void
    {
        $clock = $this->clock();
        $chain = $this->chain(new ModelTimeBudget('45', '90'), $clock, [
            $this->attempt($clock, 1, new RecipeGeneratorUnavailableException('Premier.')),
            $this->attempt($clock, 1, new RecipeGeneratorUnavailableException('Deuxième.')),
            $this->attempt($clock, 1, new RecipeGeneratorUnavailableException('Troisième.')),
        ]);

        self::assertSame(
            'Troisième. Les 2 options de secours ont échoué elles aussi. '.self::SAVED_RECIPES_HINT,
            $this->failureOf($chain)->getMessage(),
        );
    }

    /** Une tentative qui répond rend son texte sans appeler les suivantes. */
    public function testAnAnsweringAttemptStopsTheChain(): void
    {
        $clock = $this->clock();
        $third = $this->attempt($clock, 1, '{"troisieme":true}');
        $chain = $this->chain(new ModelTimeBudget('45', '90'), $clock, [
            $this->attempt($clock, 1, new RecipeGeneratorUnavailableException('Saturé.')),
            $this->attempt($clock, 1, '{"secours":true}'),
            $third,
        ]);

        self::assertSame('{"secours":true}', $chain->generate('sys', 'user', self::SCHEMA));
        self::assertSame(0, $third->calls);
    }

    /** Un refus de la première tentative remonte tel quel, sans appeler la suivante. */
    public function testARejectionStillStopsTheChainAsIs(): void
    {
        $clock = $this->clock();
        $rejection = new RecipeGeneratorRejectedException('Clé GEMINI_API_KEY invalide ou sans accès à ce modèle.', ModelFailure::InvalidKey);
        $second = $this->attempt($clock, 1, '{}');
        $chain = $this->chain(new ModelTimeBudget('45', '90'), $clock, [
            $this->attempt($clock, 1, $rejection),
            $second,
        ]);

        self::assertSame($rejection, $this->failureOf($chain));
        self::assertSame(0, $second->calls);
    }

    /** @return iterable<string, array{int, float}> */
    public static function firstModels(): iterable
    {
        yield 'refuses at once' => [1, 89.0];
        yield 'refuses after ten seconds' => [10, 80.0];
        yield 'silent until its own limit' => [45, 45.0];
    }

    /** The last attempt gets the time the others did not use, never less than its own. */
    #[DataProvider('firstModels')]
    public function testTheLastAttemptGetsTheTimeLeft(int $spent, float $expected): void
    {
        $clock = $this->clock();
        $budget = new ModelTimeBudget('45', '90');
        $gemini = $this->gemini($this->byModel($clock, [
            'gemini-a' => [$spent, [503, self::UNAVAILABLE]],
            'gemini-b' => [0, [200, self::text('{"recipes":[]}')]],
        ]), $budget, $clock);

        $this->chain($budget, $clock, [$gemini->withModel('gemini-a'), $gemini->withModel('gemini-b')])
            ->generate('sys', 'user', self::SCHEMA);

        self::assertCount(2, $this->sent);
        self::assertEqualsWithDelta(45.0, $this->sent[0]['max_duration'], 0.001, 'Someone comes after the first one.');
        self::assertEqualsWithDelta($expected, $this->sent[1]['max_duration'], 0.001);
        self::assertEqualsWithDelta($expected, $this->sent[1]['timeout'], 0.001);
    }

    /** @return iterable<string, array{string, string, int}> */
    public static function budgets(): iterable
    {
        yield 'defaults 45 / 90' => ['45', '90', 2];
        yield '20 / 60' => ['20', '60', 3];
        yield '30 / 30' => ['30', '30', 1];
    }

    /** La chaîne rend la main dans son budget total, quelle que soit la lenteur des tentatives. */
    #[DataProvider('budgets')]
    public function testTheChainNeverOverrunsItsBudget(string $attemptTimeout, string $chainBudget, int $expectedCalls): void
    {
        $clock = $this->clock();
        $budget = new ModelTimeBudget($attemptTimeout, $chainBudget);
        $attempts = array_map(
            fn (int $index): RecipeGeneratorInterface => $this->attempt(
                $clock,
                $budget->attemptSeconds(),
                new RecipeGeneratorUnavailableException(sprintf('Tentative %d muette.', $index), ModelFailure::Timeout),
            ),
            range(1, 5),
        );

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $this->failureOf($this->chain($budget, $clock, $attempts)));
        self::assertLessThanOrEqual($budget->chainSeconds(), $clock->now());
        self::assertSame($expectedCalls, array_sum(array_map(static fn (object $attempt): int => $attempt->calls, $attempts)));
    }

    // --- Rejeu de l'incident du 19/12/2026 -----------------------------------------------

    /** @return iterable<string, array{GenerationTask}> */
    public static function tasks(): iterable
    {
        yield 'recipes' => [GenerationTask::Recipes];
        yield 'receipts' => [GenerationTask::Receipts];
    }

    /** La fabrique rejoue l'incident : refus, silence coupé à 45 s, troisième modèle non lancé, 503 propre. */
    #[DataProvider('tasks')]
    public function testTheFactoryReplaysTheIncidentAsAClean503(GenerationTask $task): void
    {
        $clock = $this->clock();
        $budget = new ModelTimeBudget('45', '90');
        $client = $this->byModel($clock, [
            'gemini-a' => [1, [503, self::UNAVAILABLE]],
            'gemini-b' => [45, new TimeoutException('Idle timeout reached for "https://generativelanguage.googleapis.com/v1beta/interactions".')],
            'gemini-c' => [1, [200, self::text('{"recipes":[]}')]],
        ]);
        $chain = 'gemini-a,gemini-b,gemini-c';
        $gemini = new GeminiRecipeGenerator(
            $client,
            new NullLogger(),
            'k',
            'gemini-a',
            recipeModel: GenerationTask::Recipes === $task ? $chain : '',
            receiptModel: GenerationTask::Receipts === $task ? $chain : '',
            timeBudget: $budget,
            clock: $clock,
        );
        $factory = new RecipeGeneratorFactory(
            $gemini,
            new ClaudeRecipeGenerator(new Client(apiKey: ''), new NullLogger(), 'medium', ''),
            new NullLogger(),
            'gemini',
            timeBudget: $budget,
            clock: $clock,
        );

        $failure = $this->failureOf($factory->forTask($task));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $failure);
        self::assertSame(['gemini-a', 'gemini-b'], array_map(static fn (array $sent): mixed => $sent['body']['model'] ?? null, $this->sent));
        self::assertEqualsWithDelta(45.0, $this->sent[1]['max_duration'], 0.001);
        self::assertEqualsWithDelta(46.0, $clock->now(), 0.001);

        $response = $this->respondTo($failure);
        self::assertSame(Response::HTTP_SERVICE_UNAVAILABLE, $response->getStatusCode());
        $error = (string) (json_decode((string) $response->getContent(), true, 512, \JSON_THROW_ON_ERROR)['error'] ?? '');
        self::assertStringContainsString(self::ONE_SKIPPED, $error);
        self::assertStringContainsString(self::SAVED_RECIPES_HINT, $error);
    }

    // --- Le conteneur --------------------------------------------------------------------

    /** Le conteneur donne à la fabrique un budget de temps et l'horloge du système. */
    public function testTheContainerWiresTheFactoryWithABudgetAndTheSystemClock(): void
    {
        self::bootKernel();
        $factory = static::getContainer()->get(RecipeGeneratorFactory::class);
        self::assertInstanceOf(RecipeGeneratorFactory::class, $factory);
        self::assertNotEmpty($factory->attempts(GenerationTask::Recipes));

        self::assertTrue(property_exists($factory, 'timeBudget'), 'RecipeGeneratorFactory must hold a timeBudget property.');
        self::assertTrue(property_exists($factory, 'clock'), 'RecipeGeneratorFactory must hold a clock property.');
        self::assertInstanceOf(ModelTimeBudget::class, (new \ReflectionProperty($factory, 'timeBudget'))->getValue($factory));
        self::assertInstanceOf(SystemChainClock::class, (new \ReflectionProperty($factory, 'clock'))->getValue($factory));
    }

    // --- witnesses: each helper answers yes on what already exists ----------------------

    public function testWitnessTheRequestRecorderSeesTheTimeoutsAndTheBody(): void
    {
        $this->answering(null)->request('POST', 'https://example.test', [
            'json' => ['model' => 'gemini-a'],
            'timeout' => 12,
            'max_duration' => 7,
        ])->getStatusCode();

        self::assertCount(1, $this->sent);
        self::assertSame('gemini-a', $this->sent[0]['body']['model'] ?? null);
        self::assertEqualsWithDelta(12.0, $this->sent[0]['timeout'], 0.001);
        self::assertEqualsWithDelta(7.0, $this->sent[0]['max_duration'], 0.001);
    }

    public function testWitnessTheRequestRecorderSeesTodaysGeminiRequest(): void
    {
        (new GeminiRecipeGenerator($this->answering(null), new NullLogger(), 'k', 'gemini-a'))->generate('sys', 'user', self::SCHEMA);

        self::assertCount(1, $this->sent);
        self::assertSame('gemini-a', $this->sent[0]['body']['model'] ?? null);
        self::assertGreaterThan(0.0, $this->sent[0]['timeout']);
    }

    public function testWitnessAScriptedTimeoutReachesTodaysGeneratorAsATimeout(): void
    {
        $gemini = new GeminiRecipeGenerator(
            $this->byModel(null, ['gemini-a' => [0, new TimeoutException('Idle timeout reached.')]]),
            new NullLogger(),
            'k',
            'gemini-a',
        );

        $failure = $this->failureOf($gemini);

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $failure);
        self::assertSame(ModelFailure::Timeout, $failure->failure());
        self::assertSame(self::UNREACHABLE, $failure->getMessage());
    }

    public function testWitnessTheSequenceAnswersEachRequestInTurn(): void
    {
        $gemini = (new GeminiRecipeGenerator(
            $this->sequence(null, [[0, [400, self::BAD_REQUEST]], [0, [200, self::text('{"ok":true}')]]]),
            new NullLogger(),
            'k',
            'gemini-a',
        ))->withThinkingLevel('low');

        self::assertSame('{"ok":true}', $gemini->generate('sys', 'user', self::SCHEMA));
        self::assertCount(2, $this->sent);
        self::assertSame('low', $this->sent[0]['body']['generation_config']['thinking_level'] ?? null);
        self::assertArrayNotHasKey('generation_config', $this->sent[1]['body']);
    }

    public function testWitnessTodaysChainGivesTodaysMessageThroughTheFakeAttempts(): void
    {
        $answering = $this->attempt(null, 0, '{}');
        $chain = new FallbackRecipeGenerator([
            $this->attempt(null, 0, new RecipeGeneratorUnavailableException('Premier.')),
            $this->attempt(null, 0, new RecipeGeneratorUnavailableException('Deuxième.')),
        ], new NullLogger());

        self::assertSame('Deuxième. L\'option de secours a échoué elle aussi. '.self::SAVED_RECIPES_HINT, $this->failureOf($chain)->getMessage());

        self::assertSame('{}', $answering->generate('sys', 'user', self::SCHEMA));
        self::assertSame(1, $answering->calls);
    }

    public function testWitnessTheLogSpyFindsAWarning(): void
    {
        $spy = $this->spy();
        $spy->warning('message', ['variable' => 'MODEL_X']);
        $spy->info('autre', ['variable' => 'MODEL_Y']);

        self::assertCount(1, $this->warnings($spy));
        self::assertTrue($this->hasWarning($spy, static fn (array $context): bool => 'MODEL_X' === ($context['variable'] ?? null)));
        self::assertFalse($this->hasWarning($spy, static fn (array $context): bool => 'MODEL_Y' === ($context['variable'] ?? null)));
    }

    public function testWitnessTheListenerHelperGivesTodaysStatusAndError(): void
    {
        $response = $this->respondTo(new RecipeGeneratorUnavailableException('Quota. '.self::SAVED_RECIPES_HINT));

        self::assertSame(Response::HTTP_SERVICE_UNAVAILABLE, $response->getStatusCode());
        self::assertSame(
            'Quota. '.self::SAVED_RECIPES_HINT,
            json_decode((string) $response->getContent(), true, 512, \JSON_THROW_ON_ERROR)['error'] ?? null,
        );
    }

    public function testWitnessTheContainerHoldsTodaysFactory(): void
    {
        self::bootKernel();
        $factory = static::getContainer()->get(RecipeGeneratorFactory::class);

        self::assertInstanceOf(RecipeGeneratorFactory::class, $factory);
        self::assertNotEmpty($factory->attempts(GenerationTask::Recipes));
        self::assertTrue(property_exists($factory, 'logger'), 'The property probe must see an existing property.');
    }

    // --- helpers ---------------------------------------------------------------------------

    /** A fake clock that starts at 0.0 and only moves by whole seconds. */
    private function clock(): ChainClock
    {
        return new class implements ChainClock {
            private float $now = 0.0;

            public function now(): float
            {
                return $this->now;
            }

            public function advance(float $seconds): void
            {
                if ($seconds !== floor($seconds)) {
                    throw new \LogicException('The fake clock only moves by whole seconds.');
                }

                $this->now += $seconds;
            }
        };
    }

    /**
     * A fake attempt: when called, moves the clock by $seconds, then throws
     * $outcome or returns it; counts its calls.
     */
    private function attempt(?object $clock, float $seconds, string|\Throwable $outcome): RecipeGeneratorInterface
    {
        return new class($clock, $seconds, $outcome) implements RecipeGeneratorInterface {
            public int $calls = 0;

            public function __construct(
                private readonly ?object $clock,
                private readonly float $seconds,
                private readonly string|\Throwable $outcome,
            ) {
            }

            public function isConfigured(): bool
            {
                return true;
            }

            public function label(): string
            {
                return 'Fausse tentative';
            }

            public function configurationHint(): string
            {
                return 'FAKE_KEY';
            }

            public function generate(string $systemPrompt, string $userPayload, array $schema, array $images = []): string
            {
                ++$this->calls;
                $this->clock?->advance($this->seconds);

                if ($this->outcome instanceof \Throwable) {
                    throw $this->outcome;
                }

                return $this->outcome;
            }
        };
    }

    /** @param list<RecipeGeneratorInterface> $attempts */
    private function chain(ModelTimeBudget $budget, ChainClock $clock, array $attempts): FallbackRecipeGenerator
    {
        return new FallbackRecipeGenerator($attempts, $this->spy(), timeBudget: $budget, clock: $clock);
    }

    private function gemini(MockHttpClient $client, ModelTimeBudget $budget, ChainClock $clock): GeminiRecipeGenerator
    {
        return new GeminiRecipeGenerator($client, new NullLogger(), 'k', 'gemini-a', timeBudget: $budget, clock: $clock);
    }

    /**
     * Records the timeout, max_duration and JSON body of each request, moves
     * the clock by the scripted seconds, then answers or throws.
     *
     * @param callable(array<string, mixed>, int): array{float|int, array{int, array<string, mixed>}|\Throwable} $script
     */
    private function client(?object $clock, callable $script): MockHttpClient
    {
        return new MockHttpClient(function (string $method, string $url, array $options) use ($clock, $script): MockResponse {
            $body = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            $this->sent[] = [
                'timeout' => $options['timeout'] ?? null,
                'max_duration' => $options['max_duration'] ?? null,
                'body' => $body,
            ];
            [$seconds, $outcome] = $script($body, \count($this->sent) - 1);
            $clock?->advance((float) $seconds);

            if ($outcome instanceof \Throwable) {
                throw $outcome;
            }

            [$status, $payload] = $outcome;

            return self::response($status, $payload);
        });
    }

    /** Every request answers at once with a readable text. */
    private function answering(?object $clock): MockHttpClient
    {
        return $this->client($clock, static fn (): array => [0, [200, self::text('{}')]]);
    }

    /** @param list<array{int, array{int, array<string, mixed>}|\Throwable}> $steps the n-th request gets the n-th step */
    private function sequence(?object $clock, array $steps): MockHttpClient
    {
        return $this->client($clock, static fn (array $body, int $index): array => $steps[$index]
            ?? [0, [500, ['error' => ['message' => 'no scripted response left']]]]);
    }

    /** @param array<string, array{int, array{int, array<string, mixed>}|\Throwable}> $steps keyed by the model the request names */
    private function byModel(?object $clock, array $steps): MockHttpClient
    {
        return $this->client($clock, static fn (array $body): array => $steps[$body['model'] ?? '']
            ?? [0, [500, ['error' => ['message' => 'unexpected model']]]]);
    }

    /** @param array<string, mixed> $body */
    private static function response(int $status, array $body): MockResponse
    {
        return new MockResponse(
            json_encode($body, \JSON_THROW_ON_ERROR),
            ['http_code' => $status, 'response_headers' => ['content-type' => 'application/json']],
        );
    }

    /** @return array<string, mixed> a readable Interactions API answer */
    private static function text(string $text): array
    {
        return [
            'status' => 'completed',
            'steps' => [
                ['type' => 'thought', 'signature' => 'abc'],
                ['type' => 'model_output', 'content' => [['type' => 'text', 'text' => $text]]],
            ],
        ];
    }

    /** Keeps every log record: [level, message, context]. */
    private function spy(): AbstractLogger
    {
        return new class extends AbstractLogger {
            /** @var list<array{string, string, array<string, mixed>}> */
            public array $records = [];

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->records[] = [(string) $level, (string) $message, $context];
            }
        };
    }

    /** @return list<array{string, string, array<string, mixed>}> the warning records */
    private function warnings(AbstractLogger $spy): array
    {
        return array_values(array_filter($spy->records, static fn (array $record): bool => 'warning' === $record[0]));
    }

    /** @param callable(array<string, mixed>): bool $matches */
    private function hasWarning(AbstractLogger $spy, callable $matches): bool
    {
        foreach ($this->warnings($spy) as [, , $context]) {
            if ($matches($context)) {
                return true;
            }
        }

        return false;
    }

    /** The exception generate() raises; fails when it returns instead. */
    private function failureOf(RecipeGeneratorInterface $generator): \Throwable
    {
        try {
            $text = $generator->generate('sys', 'user', self::SCHEMA);
        } catch (\Throwable $exception) {
            return $exception;
        }

        self::fail(sprintf('generate() must fail, it returned %s.', var_export($text, true)));
    }

    private function respondTo(\Throwable $exception): Response
    {
        $event = new ExceptionEvent(
            $this->createMock(HttpKernelInterface::class),
            Request::create('/api/recipes/suggest'),
            HttpKernelInterface::MAIN_REQUEST,
            $exception,
        );

        (new ApiExceptionListener(new NullLogger(), false))($event);

        $response = $event->getResponse();
        self::assertNotNull($response, 'Every error under /api must come out as JSON.');

        return $response;
    }
}
