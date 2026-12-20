<?php

declare(strict_types=1);

namespace App\Service\Stock;

use App\Enum\Unit;

/**
 * Une ligne à déduire, telle que décidée par {@see SpiceConsumptionPlanner}.
 *
 * `capped` : une épice dont il reste moins que la dose est demandée pour ce qui
 * reste — zéro si le pot est vide ou absent. Ce n'est jamais un manque.
 */
final readonly class PlannedConsumption
{
    public function __construct(
        public string $key,
        public string $label,
        public float $quantity,
        public Unit $unit,
        public bool $spice,
        public bool $capped,
    ) {
    }
}
