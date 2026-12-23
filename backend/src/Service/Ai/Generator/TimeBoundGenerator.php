<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/** A generator whose attempt can be given another duration than the default one. */
interface TimeBoundGenerator extends RecipeGeneratorInterface
{
    /** The same generator, whose next attempts last at most this long. */
    public function withAttemptSeconds(float $seconds): self;
}
