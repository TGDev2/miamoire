<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/**
 * L'horloge monotone du système : un réglage de l'heure murale ne fait ni
 * avancer ni reculer un délai.
 */
final class SystemChainClock implements ChainClock
{
    public function now(): float
    {
        return hrtime(true) / 1e9;
    }
}
