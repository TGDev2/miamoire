<?php

declare(strict_types=1);

namespace App\EventListener;

use App\Http\ModelCall;
use App\Http\RequestContext;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ControllerEvent;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/**
 * Caps the actions marked `#[ModelCall]`: each call spends a free quota or a
 * paid key, and creating a household is public.
 *
 * The household is authenticated first — an unauthenticated caller gets its
 * 400, 401 or 404 and consumes nothing — then one token is taken from two
 * buckets of the named limiter: the household's and the client address's.
 * A refusal ends in a 429 that ApiExceptionListener turns into `{"error": …}`.
 */
#[AsEventListener(event: 'kernel.controller')]
final class ModelCallThrottleListener
{
    private const REFUSAL = 'Trop de demandes en peu de temps. Réessayez dans quelques minutes.';

    public function __construct(
        private readonly RequestContext $context,
        private readonly RateLimiterFactoryInterface $recipeSuggestionLimiter,
        private readonly RateLimiterFactoryInterface $receiptReadingLimiter,
    ) {
    }

    public function __invoke(ControllerEvent $event): void
    {
        $modelCall = $event->getAttributes(ModelCall::class)[0] ?? null;
        if (!$modelCall instanceof ModelCall) {
            return;
        }

        $limiter = $this->limiter($modelCall->limiter);
        $household = $this->context->household();
        $address = $event->getRequest()->getClientIp() ?? 'unknown';

        foreach (['household:'.$household->getId(), 'ip:'.$address] as $key) {
            if (!$limiter->create($key)->consume()->isAccepted()) {
                throw new TooManyRequestsHttpException(null, self::REFUSAL);
            }
        }
    }

    private function limiter(string $name): RateLimiterFactoryInterface
    {
        return match ($name) {
            'recipe_suggestion' => $this->recipeSuggestionLimiter,
            'receipt_reading' => $this->receiptReadingLimiter,
            default => throw new \LogicException(sprintf('No rate limiter named "%s" for #[ModelCall].', $name)),
        };
    }
}
