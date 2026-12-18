<?php

declare(strict_types=1);

namespace App\Tests\EventListener;

use App\Controller\GroceryReturnController;
use App\Controller\RecipeController;
use App\Entity\Household;
use App\EventListener\ModelCallThrottleListener;
use App\Http\ModelCall;
use App\Http\RequestContext;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ControllerEvent;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Symfony\Component\HttpKernel\Exception\UnauthorizedHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\Yaml\Yaml;

/**
 * Les deux routes qui appellent un modèle (quota gratuit ou clé payante) sont
 * plafonnées par foyer et par adresse ; les autres routes ne sont pas touchées,
 * et un appelant refusé à l'authentification ne consomme rien.
 */
class ModelCallThrottleListenerTest extends KernelTestCase
{
    private const MESSAGE = 'Trop de demandes en peu de temps. Réessayez dans quelques minutes.';
    private const ADDRESS = '203.0.113.7';
    private const OTHER_ADDRESS = '198.51.100.4';

    private RateLimiterFactory $recipeSuggestionLimiter;
    private RateLimiterFactory $receiptReadingLimiter;

    protected function setUp(): void
    {
        $this->recipeSuggestionLimiter = self::limiter('recipe_suggestion');
        $this->receiptReadingLimiter = self::limiter('receipt_reading');
    }

    public function testTheTwoModelRoutesNameTheirLimiter(): void
    {
        self::assertSame(['recipe_suggestion'], self::modelCallLimiters(RecipeController::class, 'suggest'), 'RecipeController::suggest must carry #[ModelCall(\'recipe_suggestion\')]');
        self::assertSame(['receipt_reading'], self::modelCallLimiters(GroceryReturnController::class, 'receipt'), 'GroceryReturnController::receipt must carry #[ModelCall(\'receipt_reading\')]');
    }

    public function testAnActionWithoutModelCallIsLeftAlone(): void
    {
        $context = $this->createMock(RequestContext::class);
        $context->expects(self::never())->method('household');

        $listener = new ModelCallThrottleListener($context, $this->recipeSuggestionLimiter, $this->receiptReadingLimiter);

        for ($call = 0; $call < 3; ++$call) {
            $listener($this->event([new RecipeController(), 'prompt'], self::ADDRESS));
        }
    }

    public function testTheThirdSuggestionWithinTheHourIsRefused(): void
    {
        $household = new Household('Foyer de test');

        $this->suggest($household, self::ADDRESS);
        $this->suggest($household, self::ADDRESS);

        $this->assertRefused(fn () => $this->suggest($household, self::ADDRESS), 'the third suggestion within the hour must be refused');
    }

    public function testTheCeilingAlsoHoldsPerAddress(): void
    {
        $household = new Household('Foyer de test');
        $this->suggest($household, self::ADDRESS);
        $this->suggest($household, self::ADDRESS);

        $this->assertRefused(
            fn () => $this->suggest(new Household('Foyer voisin'), self::ADDRESS),
            'another household from an exhausted address must be refused',
        );

        $this->suggest(new Household('Foyer lointain'), self::OTHER_ADDRESS);
        $this->addToAssertionCount(1);
    }

    public function testTheTwoLimitersAreIndependent(): void
    {
        $household = new Household('Foyer de test');
        $this->suggest($household, self::ADDRESS);
        $this->suggest($household, self::ADDRESS);
        $this->assertRefused(fn () => $this->suggest($household, self::ADDRESS), 'the recipe ceiling must be exhausted first');

        $this->listenerFor($household)($this->event([new GroceryReturnController(), 'receipt'], self::ADDRESS));
        $this->addToAssertionCount(1);
    }

    #[DataProvider('authenticationFailures')]
    public function testAnAuthenticationFailureEscapesAndConsumesNothing(\Throwable $failure): void
    {
        $context = $this->createMock(RequestContext::class);
        $context->method('household')->willThrowException($failure);
        $listener = new ModelCallThrottleListener($context, $this->recipeSuggestionLimiter, $this->receiptReadingLimiter);

        for ($call = 0; $call < 3; ++$call) {
            try {
                $listener($this->event([new RecipeController(), 'suggest'], self::ADDRESS));
                self::fail('The listener must let the authentication failure escape.');
            } catch (\Throwable $escaped) {
                self::assertSame($failure, $escaped, sprintf('the authentication failure must escape unchanged: got %s (%s)', $escaped::class, $escaped->getMessage()));
            }
        }

        $household = new Household('Foyer de test');
        $this->suggest($household, self::ADDRESS);
        $this->suggest($household, self::ADDRESS);
        $this->addToAssertionCount(1);
    }

    /** @return iterable<string, array{\Throwable}> */
    public static function authenticationFailures(): iterable
    {
        yield 'no household selected (400)' => [new BadRequestHttpException('Aucun foyer sélectionné.')];
        yield 'wrong household code (401)' => [new UnauthorizedHttpException('Header', 'Code du foyer incorrect.')];
        yield 'household gone (404)' => [new NotFoundHttpException('Ce foyer n\'existe plus. Choisissez-en un autre.')];
    }

    public function testTheConfigurationDeclaresBothCeilings(): void
    {
        /** @var array<string, mixed> $config */
        $config = Yaml::parseFile(dirname(__DIR__, 2).'/config/packages/rate_limiter.yaml');

        foreach (['recipe_suggestion' => 30, 'receipt_reading' => 10] as $name => $limit) {
            $limiter = self::declaredLimiter($config['framework'] ?? null, $name);
            self::assertIsArray($limiter, sprintf('rate_limiter.yaml must declare the %s limiter under framework.rate_limiter', $name));
            self::assertSame('sliding_window', $limiter['policy'] ?? null, sprintf('%s policy', $name));
            self::assertSame($limit, $limiter['limit'] ?? null, sprintf('%s limit', $name));
            self::assertSame('1 hour', $limiter['interval'] ?? null, sprintf('%s interval', $name));

            $testLimiter = self::declaredLimiter(self::child($config['when@test'] ?? null, 'framework'), $name);
            self::assertIsArray($testLimiter, sprintf('rate_limiter.yaml must redeclare the %s limiter under when@test', $name));
            self::assertSame(100000, $testLimiter['limit'] ?? null, sprintf('%s limit under when@test', $name));
        }
    }

    public function testTheKernelRegistersTheListener(): void
    {
        self::bootKernel();

        /** @var EventDispatcherInterface $dispatcher */
        $dispatcher = static::getContainer()->get('event_dispatcher');

        self::assertTrue(
            self::hasListener($dispatcher, 'kernel.controller', ModelCallThrottleListener::class),
            'the kernel does not register ModelCallThrottleListener on kernel.controller',
        );
    }

    private function suggest(Household $household, string $address): void
    {
        $this->listenerFor($household)($this->event([new RecipeController(), 'suggest'], $address));
    }

    private function listenerFor(Household $household): ModelCallThrottleListener
    {
        $context = $this->createMock(RequestContext::class);
        $context->method('household')->willReturn($household);

        return new ModelCallThrottleListener($context, $this->recipeSuggestionLimiter, $this->receiptReadingLimiter);
    }

    /** @param callable(): void $call */
    private function assertRefused(callable $call, string $guarantee): void
    {
        try {
            $call();
        } catch (TooManyRequestsHttpException $refusal) {
            self::assertSame(429, $refusal->getStatusCode(), $guarantee);
            self::assertSame(self::MESSAGE, $refusal->getMessage(), $guarantee);

            return;
        }

        self::fail(sprintf('%s: no 429 was raised', $guarantee));
    }

    private function event(callable $controller, string $address): ControllerEvent
    {
        return new ControllerEvent(
            $this->createMock(HttpKernelInterface::class),
            $controller,
            Request::create('/api/test', 'POST', server: ['REMOTE_ADDR' => $address]),
            HttpKernelInterface::MAIN_REQUEST,
        );
    }

    private static function limiter(string $id): RateLimiterFactory
    {
        return new RateLimiterFactory(
            ['id' => $id, 'policy' => 'sliding_window', 'limit' => 2, 'interval' => '1 hour'],
            new InMemoryStorage(),
        );
    }

    /** @return list<mixed> the limiter named by each #[ModelCall] of the action */
    private static function modelCallLimiters(string $class, string $method): array
    {
        return array_map(
            static fn (\ReflectionAttribute $attribute): mixed => $attribute->newInstance()->limiter,
            (new \ReflectionMethod($class, $method))->getAttributes(ModelCall::class),
        );
    }

    /** @return array<string, mixed>|null */
    private static function declaredLimiter(mixed $framework, string $name): ?array
    {
        $limiter = self::child(self::child($framework, 'rate_limiter'), $name);

        return is_array($limiter) ? $limiter : null;
    }

    private static function child(mixed $node, string $key): mixed
    {
        return is_array($node) ? ($node[$key] ?? null) : null;
    }

    private static function hasListener(EventDispatcherInterface $dispatcher, string $event, string $class): bool
    {
        foreach ($dispatcher->getListeners($event) as $listener) {
            $object = is_array($listener) ? $listener[0] : $listener;
            if ($object instanceof $class) {
                return true;
            }
        }

        return false;
    }
}
