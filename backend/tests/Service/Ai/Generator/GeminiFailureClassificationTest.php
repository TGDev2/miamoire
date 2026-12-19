<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\Generator;

use App\EventListener\ApiExceptionListener;
use App\Exception\StockException;
use App\Service\Ai\Generator\FallbackRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\ModelCallFailure;
use App\Service\Ai\Generator\ModelFailure;
use App\Service\Ai\Generator\RecipeGeneratorRejectedException;
use App\Service\Ai\Generator\RecipeGeneratorUnavailableException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\Exception\TimeoutException;
use Symfony\Component\HttpClient\Exception\TransportException;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\HttpKernelInterface;

/**
 * Each Gemini failure carries its exact cause (ModelFailure) and a detail, and
 * an unknown or retired model lets the chain move on instead of stopping it.
 */
class GeminiFailureClassificationTest extends TestCase
{
    private const SCHEMA = ['type' => 'object', 'properties' => ['recipes' => ['type' => 'array']]];

    private const SECRET = 'AIza-test-secret';

    private const UNREACHABLE = 'Le service de recettes est injoignable. Vérifiez votre connexion et réessayez.';

    private const DAILY_QUOTA = 'Quota quotidien Gemini atteint : il repart à minuit, heure du Pacifique.';

    private const MINUTE_QUOTA = 'Quota Gemini dépassé : trop de requêtes en peu de temps. Réessayez dans quelques instants.';

    private const INVALID_KEY = 'Clé GEMINI_API_KEY invalide ou sans accès à ce modèle.';

    /** @var list<array<string, mixed>> JSON bodies sent to Gemini, in order. */
    private array $requests = [];

    // --- ModelFailure ----------------------------------------------------------

    public function testModelFailureIsAStringEnumWithExactlyTheseCasesAndLabels(): void
    {
        self::assertTrue(enum_exists(ModelFailure::class), 'The enum App\Service\Ai\Generator\ModelFailure does not exist.');

        $enum = new \ReflectionEnum(ModelFailure::class);
        self::assertTrue($enum->isBacked());
        self::assertSame('string', (string) $enum->getBackingType());

        $cases = [];
        foreach (ModelFailure::cases() as $case) {
            $cases[$case->name] = [$case->value, $case->label()];
        }

        self::assertSame([
            'Quota' => ['quota', 'quota'],
            'UnknownModel' => ['unknown_model', 'modèle inconnu'],
            'RejectedParameter' => ['rejected_parameter', 'paramètre refusé'],
            'Timeout' => ['timeout', 'délai dépassé'],
            'InvalidKey' => ['invalid_key', 'clé refusée'],
            'Unavailable' => ['unavailable', 'indisponible'],
            'Unreadable' => ['unreadable', 'réponse inexploitable'],
            'Rejected' => ['rejected', 'requête refusée'],
        ], $cases);
    }

    // --- ModelCallFailure and the two exceptions --------------------------------

    public function testModelCallFailureDeclaresFailureAndDetail(): void
    {
        self::assertTrue(interface_exists(ModelCallFailure::class), 'The interface App\Service\Ai\Generator\ModelCallFailure does not exist.');

        $interface = new \ReflectionClass(ModelCallFailure::class);
        self::assertTrue($interface->hasMethod('failure'), 'ModelCallFailure must declare failure().');
        self::assertTrue($interface->hasMethod('detail'), 'ModelCallFailure must declare detail().');
        self::assertSame(ModelFailure::class, (string) $interface->getMethod('failure')->getReturnType());
        self::assertSame('string', (string) $interface->getMethod('detail')->getReturnType());
    }

    public function testAnUnavailableExceptionBuiltWithAMessageIsAPlainUnavailableFailure(): void
    {
        $exception = new RecipeGeneratorUnavailableException('Quota atteint.');

        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertSame(ModelFailure::Unavailable, $exception->failure());
        self::assertSame('', $exception->detail());
        self::assertSame('Quota atteint.', $exception->getMessage());
    }

    public function testTheRejectedExceptionIsAStockExceptionThatStopsTheChain(): void
    {
        self::assertTrue(class_exists(RecipeGeneratorRejectedException::class), 'The class App\Service\Ai\Generator\RecipeGeneratorRejectedException does not exist.');

        $exception = new RecipeGeneratorRejectedException('Requête refusée.');

        self::assertInstanceOf(StockException::class, $exception);
        self::assertNotInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertSame(ModelFailure::Rejected, $exception->failure());
    }

    // --- HTTP statuses -----------------------------------------------------------

    /** @return iterable<string, array{array<string, mixed>, string}> */
    public static function quotas(): iterable
    {
        yield 'per day' => [self::quotaBody('GenerateRequestsPerDayPerProjectPerModel-FreeTier'), self::DAILY_QUOTA];
        yield 'per minute' => [self::quotaBody('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'), self::MINUTE_QUOTA];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('quotas')]
    public function testA429IsAQuotaFailureWithTodaysMessage(array $body, string $message): void
    {
        $exception = $this->failureOf($this->gemini([[429, $body]]));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::Quota, $exception->failure());
        self::assertSame($message, $exception->getMessage());
    }

    public function testA503IsAnUnavailableFailure(): void
    {
        $exception = $this->failureOf($this->gemini([[503, ['error' => [
            'code' => 503,
            'status' => 'UNAVAILABLE',
            'message' => 'The model is overloaded.',
        ]]]]));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::Unavailable, $exception->failure());
    }

    /** @return iterable<string, array{int, string}> */
    public static function refusedKeys(): iterable
    {
        yield '401' => [401, 'UNAUTHENTICATED'];
        yield '403' => [403, 'PERMISSION_DENIED'];
    }

    #[DataProvider('refusedKeys')]
    public function testA401OrA403IsAnInvalidKeyRejection(int $status, string $errorStatus): void
    {
        $exception = $this->failureOf($this->gemini([[$status, ['error' => [
            'code' => $status,
            'status' => $errorStatus,
            'message' => 'API key not valid. Please pass a valid API key.',
        ]]]]));

        self::assertInstanceOf(RecipeGeneratorRejectedException::class, $exception);
        self::assertSame(ModelFailure::InvalidKey, $exception->failure());
        self::assertSame(self::INVALID_KEY, $exception->getMessage());
    }

    // --- unknown or retired model ----------------------------------------------

    /** @return iterable<string, array{int, array<string, mixed>}> */
    public static function unknownModels(): iterable
    {
        yield '404' => [404, ['error' => ['code' => 404, 'message' => 'Model is gone.']]];
        yield 'error.status NOT_FOUND' => [400, ['error' => ['code' => 400, 'status' => 'NOT_FOUND', 'message' => 'Model is gone.']]];
        yield '400 whose message says not found' => [400, ['error' => [
            'code' => 400,
            'status' => 'INVALID_ARGUMENT',
            'message' => 'Model gemini-retired is NOT FOUND for API version v1beta.',
        ]]];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('unknownModels')]
    public function testAnUnknownModelLetsTheChainMoveOnAndNamesTheSettings(int $status, array $body): void
    {
        $logger = new FailureRecordingLogger();
        $exception = $this->failureOf($this->gemini([[$status, $body]], $logger, model: 'gemini-retired'));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::UnknownModel, $exception->failure());

        foreach (['gemini-retired', 'GEMINI_MODEL', 'GEMINI_RECIPE_MODEL', 'GEMINI_RECEIPT_MODEL'] as $expected) {
            self::assertStringContainsString($expected, $exception->getMessage());
        }

        self::assertTrue(
            $logger->has('warning', static fn (array $context): bool => \in_array('gemini-retired', $context, true)),
            'A warning whose context holds the requested model must be logged.',
        );
    }

    // --- other rejections --------------------------------------------------------

    public function testAnOrdinary400IsARejectionThatNamesGeminiModel(): void
    {
        $exception = $this->failureOf($this->gemini([[400, ['error' => [
            'code' => 400,
            'status' => 'INVALID_ARGUMENT',
            'message' => 'Invalid JSON payload received.',
        ]]]]));

        self::assertInstanceOf(RecipeGeneratorRejectedException::class, $exception);
        self::assertSame(ModelFailure::Rejected, $exception->failure());
        self::assertStringContainsString('GEMINI_MODEL', $exception->getMessage());
    }

    public function testAnother4xxIsARejection(): void
    {
        $exception = $this->failureOf($this->gemini([[422, ['error' => [
            'code' => 422,
            'message' => 'Unprocessable request.',
        ]]]]));

        self::assertInstanceOf(RecipeGeneratorRejectedException::class, $exception);
        self::assertSame(ModelFailure::Rejected, $exception->failure());
    }

    public function testAnAnswerWithoutUsableTextIsUnreadable(): void
    {
        $exception = $this->failureOf($this->gemini([[200, [
            'status' => 'completed',
            'steps' => [['type' => 'thought', 'signature' => 'abc']],
        ]]]));

        self::assertInstanceOf(RecipeGeneratorRejectedException::class, $exception);
        self::assertSame(ModelFailure::Unreadable, $exception->failure());
    }

    // --- transport ---------------------------------------------------------------

    public function testATimeoutIsATimeoutFailure(): void
    {
        $exception = $this->failureOf($this->geminiThrowing(new TimeoutException('Idle timeout reached for "https://generativelanguage.googleapis.com".')));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::Timeout, $exception->failure());
        self::assertSame(self::UNREACHABLE, $exception->getMessage());
    }

    public function testAnotherTransportErrorIsAnUnavailableFailure(): void
    {
        $exception = $this->failureOf($this->geminiThrowing(new TransportException('Could not resolve host: generativelanguage.googleapis.com')));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::Unavailable, $exception->failure());
        self::assertSame(self::UNREACHABLE, $exception->getMessage());
    }

    // --- detail() ----------------------------------------------------------------

    public function testTheDetailOfAnHttpFailureGivesTheStatusTheErrorStatusAndTheMessage(): void
    {
        $exception = $this->failureOf($this->gemini([[429, ['error' => [
            'code' => 429,
            'status' => 'RESOURCE_EXHAUSTED',
            'message' => 'Quota exceeded for metric generate_content_free_tier_requests.',
        ]]]]));

        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertStringStartsWith('HTTP 429', $exception->detail());
        self::assertStringContainsString('RESOURCE_EXHAUSTED', $exception->detail());
        self::assertStringContainsString('Quota exceeded', $exception->detail());
    }

    public function testTheDetailKeepsTheFirst200CharactersOfALongMessage(): void
    {
        $message = str_repeat('abcdefghij', 30);

        $exception = $this->failureOf($this->gemini([[503, ['error' => [
            'code' => 503,
            'status' => 'UNAVAILABLE',
            'message' => $message,
        ]]]]));

        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertStringStartsWith('HTTP 503', $exception->detail());
        self::assertStringContainsString('UNAVAILABLE', $exception->detail());
        self::assertStringContainsString(substr($message, 0, 200), $exception->detail());
    }

    public function testTheDetailOfATransportFailureGivesTheTransportMessage(): void
    {
        $exception = $this->failureOf($this->geminiThrowing(new TransportException('Could not resolve host: generativelanguage.googleapis.com')));

        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertStringContainsString('Could not resolve host: generativelanguage.googleapis.com', $exception->detail());
    }

    /** @return iterable<string, array{int, array<string, mixed>}> */
    public static function everyHttpFailure(): iterable
    {
        yield '429' => [429, self::quotaBody('GenerateRequestsPerDayPerProjectPerModel-FreeTier')];
        yield '503' => [503, ['error' => ['code' => 503, 'status' => 'UNAVAILABLE', 'message' => 'Overloaded.']]];
        yield '401' => [401, ['error' => ['code' => 401, 'status' => 'UNAUTHENTICATED', 'message' => 'API key not valid.']]];
        yield '403' => [403, ['error' => ['code' => 403, 'status' => 'PERMISSION_DENIED', 'message' => 'Denied.']]];
        yield '404' => [404, ['error' => ['code' => 404, 'status' => 'NOT_FOUND', 'message' => 'Model not found.']]];
        yield '400' => [400, ['error' => ['code' => 400, 'status' => 'INVALID_ARGUMENT', 'message' => 'Invalid.']]];
        yield '422' => [422, ['error' => ['code' => 422, 'message' => 'Unprocessable.']]];
        yield '200 unreadable' => [200, ['status' => 'completed', 'steps' => []]];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('everyHttpFailure')]
    public function testTheApiKeyNeverLeaksIntoAFailure(int $status, array $body): void
    {
        $logger = new FailureRecordingLogger();
        $exception = $this->failureOf($this->gemini([[$status, $body]], $logger));

        $this->assertNoSecretIn($exception, $logger);
    }

    public function testTheApiKeyNeverLeaksIntoATransportFailure(): void
    {
        foreach ([new TimeoutException('Idle timeout reached.'), new TransportException('Connection refused.')] as $transport) {
            $logger = new FailureRecordingLogger();
            $exception = $this->failureOf($this->geminiThrowing($transport, $logger));

            $this->assertNoSecretIn($exception, $logger);
        }
    }

    // --- FallbackRecipeGenerator -----------------------------------------------

    public function testTheChainMovesPastAnUnknownModel(): void
    {
        $a = $this->geminiByModel([
            'gemini-a' => [404, ['error' => ['code' => 404, 'status' => 'NOT_FOUND', 'message' => 'Model not found.']]],
            'gemini-b' => [200, self::text('{"from":"b"}')],
        ]);
        $chain = new FallbackRecipeGenerator([$a, $a->withModel('gemini-b')], new NullLogger());

        self::assertSame('{"from":"b"}', $chain->generate('sys', 'user', self::SCHEMA));
        self::assertSame(['gemini-a', 'gemini-b'], $this->sentModels());
    }

    public function testTheChainStopsOnAnOrdinary400WithoutAskingTheNextModel(): void
    {
        $a = $this->geminiByModel([
            'gemini-a' => [400, ['error' => ['code' => 400, 'status' => 'INVALID_ARGUMENT', 'message' => 'Invalid JSON payload received.']]],
            'gemini-b' => [200, self::text('{"from":"b"}')],
        ]);
        $chain = new FallbackRecipeGenerator([$a, $a->withModel('gemini-b')], new NullLogger());

        $exception = $this->failureOf($chain);

        self::assertInstanceOf(RecipeGeneratorRejectedException::class, $exception);
        self::assertSame(ModelFailure::Rejected, $exception->failure());
        self::assertSame(['gemini-a'], $this->sentModels());
    }

    // --- ApiExceptionListener ----------------------------------------------------

    public function testARejectionBecomesA422(): void
    {
        $response = $this->respondTo(new RecipeGeneratorRejectedException('Requête refusée par Gemini.'));

        self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response->getStatusCode());
    }

    public function testAnUnknownModelBecomesA503(): void
    {
        $exception = $this->failureOf($this->gemini([[404, ['error' => ['code' => 404, 'status' => 'NOT_FOUND', 'message' => 'Model not found.']]]]));
        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(ModelFailure::UnknownModel, $exception->failure());

        $response = $this->respondTo($exception);

        self::assertSame(Response::HTTP_SERVICE_UNAVAILABLE, $response->getStatusCode());
    }

    // --- witnesses: each helper answers yes on what already exists ----------------

    public function testWitnessTheRecorderSeesTodaysRequestAndAnswer(): void
    {
        $text = $this->gemini([[200, self::text('{"ok":true}')]])->generate('sys', 'user', self::SCHEMA);

        self::assertSame('{"ok":true}', $text);
        self::assertSame(['gemini-a'], $this->sentModels());
    }

    public function testWitnessFailureOfCatchesTodaysException(): void
    {
        $exception = $this->failureOf($this->gemini([[503, ['error' => ['message' => 'Overloaded.']]]]));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
    }

    public function testWitnessAThrownTransportErrorReachesTodaysGenerator(): void
    {
        $exception = $this->failureOf($this->geminiThrowing(new TimeoutException('Idle timeout reached.')));

        self::assertInstanceOf(RecipeGeneratorUnavailableException::class, $exception);
        self::assertSame(self::UNREACHABLE, $exception->getMessage());
    }

    public function testWitnessTheRecordingLoggerFindsAWarningWithTheModel(): void
    {
        $logger = new FailureRecordingLogger();
        $logger->warning('message', ['model' => 'gemini-retired']);

        self::assertTrue($logger->has('warning', static fn (array $context): bool => \in_array('gemini-retired', $context, true)));
    }

    public function testWitnessTheSecretScannerFindsTheKeyWhenItIsThere(): void
    {
        self::assertTrue(self::holdsSecret('Clé '.self::SECRET.' refusée.'));
        self::assertTrue(self::holdsSecret(['context' => ['nested' => self::SECRET]]));
        self::assertFalse(self::holdsSecret(['context' => 'nothing to see']));
    }

    public function testWitnessTheListenerHelperGivesTodaysStatus(): void
    {
        self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->respondTo(new StockException('Quantité invalide.'))->getStatusCode());
        self::assertSame(Response::HTTP_SERVICE_UNAVAILABLE, $this->respondTo(new RecipeGeneratorUnavailableException('Quota.'))->getStatusCode());
    }

    // --- helpers -------------------------------------------------------------------

    /** @param list<array{int, array<string, mixed>}> $responses */
    private function gemini(array $responses, ?AbstractLogger $logger = null, string $model = 'gemini-a'): GeminiRecipeGenerator
    {
        $client = new MockHttpClient(function (string $method, string $url, array $options) use (&$responses): MockResponse {
            $this->requests[] = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            [$status, $body] = array_shift($responses) ?? [500, ['error' => ['message' => 'no scripted response left']]];

            return self::response($status, $body);
        });

        return new GeminiRecipeGenerator($client, $logger ?? new NullLogger(), self::SECRET, $model);
    }

    /** @param array<string, array{int, array<string, mixed>}> $byModel */
    private function geminiByModel(array $byModel): GeminiRecipeGenerator
    {
        $client = new MockHttpClient(function (string $method, string $url, array $options) use ($byModel): MockResponse {
            $body = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);
            $this->requests[] = $body;
            [$status, $payload] = $byModel[$body['model'] ?? ''] ?? [500, ['error' => ['message' => 'unexpected model']]];

            return self::response($status, $payload);
        });

        return new GeminiRecipeGenerator($client, new NullLogger(), self::SECRET, 'gemini-a');
    }

    /** A client whose every request fails in transport with this exception. */
    private function geminiThrowing(\Throwable $transport, ?AbstractLogger $logger = null): GeminiRecipeGenerator
    {
        $client = new MockHttpClient(function (string $method, string $url, array $options) use ($transport): MockResponse {
            $this->requests[] = json_decode($options['body'], true, 512, \JSON_THROW_ON_ERROR);

            throw $transport;
        });

        return new GeminiRecipeGenerator($client, $logger ?? new NullLogger(), self::SECRET, 'gemini-a');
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

    /** @return array<string, mixed> a 429 body naming this quota */
    private static function quotaBody(string $quotaId): array
    {
        return ['error' => [
            'code' => 429,
            'status' => 'RESOURCE_EXHAUSTED',
            'message' => 'You exceeded your current quota.',
            'details' => [[
                '@type' => 'type.googleapis.com/google.rpc.QuotaFailure',
                'violations' => [['quotaId' => $quotaId]],
            ]],
        ]];
    }

    /** The exception generate() raises; fails when it returns instead. */
    private function failureOf(GeminiRecipeGenerator|FallbackRecipeGenerator $generator): \Throwable
    {
        try {
            $text = $generator->generate('sys', 'user', self::SCHEMA);
        } catch (\Throwable $exception) {
            return $exception;
        }

        self::fail(sprintf('generate() must fail, it returned %s.', var_export($text, true)));
    }

    /** @return list<mixed> the model named by each recorded request */
    private function sentModels(): array
    {
        return array_map(static fn (array $body): mixed => $body['model'] ?? null, $this->requests);
    }

    private function assertNoSecretIn(\Throwable $exception, FailureRecordingLogger $logger): void
    {
        self::assertInstanceOf(ModelCallFailure::class, $exception);
        self::assertFalse(self::holdsSecret($exception->detail()), 'detail() must not hold the API key.');
        self::assertFalse(self::holdsSecret($exception->getMessage()), 'getMessage() must not hold the API key.');

        foreach ($logger->records as [$level, $message, $context]) {
            self::assertFalse(self::holdsSecret([$message, $context]), sprintf('The %s record « %s » must not hold the API key.', $level, $message));
        }
    }

    private static function holdsSecret(mixed $value): bool
    {
        if (is_array($value)) {
            foreach ($value as $key => $item) {
                if (self::holdsSecret((string) $key) || self::holdsSecret($item)) {
                    return true;
                }
            }

            return false;
        }

        if ($value instanceof \Throwable) {
            return self::holdsSecret($value->getMessage());
        }

        if (is_scalar($value) || $value instanceof \Stringable) {
            return str_contains((string) $value, self::SECRET);
        }

        return str_contains(var_export($value, true), self::SECRET);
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

/** Keeps every log record: [level, message, context]. */
final class FailureRecordingLogger extends AbstractLogger
{
    /** @var list<array{string, string, array<string, mixed>}> */
    public array $records = [];

    public function log($level, string|\Stringable $message, array $context = []): void
    {
        $this->records[] = [(string) $level, (string) $message, $context];
    }

    /** @param callable(array<string, mixed>, string): bool $matches */
    public function has(string $level, callable $matches): bool
    {
        foreach ($this->records as [$recordLevel, $message, $context]) {
            if ($level === $recordLevel && $matches($context, $message)) {
                return true;
            }
        }

        return false;
    }
}
