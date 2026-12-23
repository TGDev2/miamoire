<?php

declare(strict_types=1);

namespace App\Service\Dinner;

use App\Enum\DinnerState;
use App\Service\Ai\RecipePlan;

/** Tonight's dinner as it can be shown now. */
final readonly class DinnerView
{
    /**
     * @param ?string                                                              $id    names this evening's ideas; `null` when there are none
     * @param list<array{index: int, recipe: array<string, mixed>, plan: RecipePlan}> $ideas only those that can still be cooked; `index` never changes
     */
    public function __construct(
        public DinnerState $state,
        public ?string $id = null,
        public array $ideas = [],
        public ?string $failure = null,
        public ?string $cookedName = null,
    ) {
    }
}
