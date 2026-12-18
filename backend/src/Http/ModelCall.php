<?php

declare(strict_types=1);

namespace App\Http;

/**
 * Marks an action that calls a model provider (free quota or paid key).
 *
 * `ModelCallThrottleListener` authenticates the household and consumes the
 * named rate limiter before the action runs, per household and per address.
 */
#[\Attribute(\Attribute::TARGET_METHOD)]
final class ModelCall
{
    public function __construct(public readonly string $limiter)
    {
    }
}
