<?php

declare(strict_types=1);

namespace App\Service\Dinner;

use App\Entity\Dinner;
use App\Entity\Household;
use App\Enum\DinnerState;
use App\Enum\RecipePlanStatus;
use App\Exception\StockException;
use App\Repository\DinnerRepository;
use App\Service\Ai\Generator\RecipeGeneratorNotConfiguredException;
use App\Service\Ai\Generator\RecipeGeneratorUnavailableException;
use App\Service\Ai\RecipePlan;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\Ai\Safety\DietaryGuardFactory;

/**
 * The dinner the household finds when it opens the application.
 *
 * Prepared once a day by the first phone that asks, then served to all of them
 * without calling the model again. The recipes are kept, their verdict is not:
 * stock and exclusions change during the day, so each reading plans them again
 * and drops what can no longer be cooked.
 */
class DinnerService
{
    /** Over the 90 s a chain of models may take: past this, the phone that asked is gone. */
    private const ABANDONED_AFTER = '-3 minutes';
    /** A failure is worth showing for a while; later in the day, it is only an old attempt. */
    private const FAILURE_FORGOTTEN_AFTER = '-1 hour';

    public function __construct(
        private readonly DinnerRepository $dinners,
        private readonly RecipeSuggestionService $suggestions,
        private readonly RecipePlanService $planner,
        private readonly DietaryGuardFactory $guards,
    ) {
    }

    public function view(Household $household): DinnerView
    {
        return $this->viewOf($household, $this->dinners->current($household));
    }

    /**
     * Prepares tonight's dinner, unless there is nothing left to do: ideas are
     * ready, dinner is eaten, or another phone is already at it.
     */
    public function prepare(Household $household, RecipeRequest $request): DinnerView
    {
        $current = $this->dinners->current($household);
        $view = $this->viewOf($household, $current);

        if (!\in_array($view->state, [DinnerState::None, DinnerState::Failed], true)) {
            return $view;
        }

        $id = $this->dinners->claim($household, $current);
        if (null === $id) {
            return $this->view($household);
        }

        try {
            $result = $this->suggestions->suggest($household, $request);
        } catch (\Throwable $exception) {
            // « The ideas were all set aside » is worth reading; a technical message is not.
            $readable = $exception instanceof StockException
                && !$exception instanceof RecipeGeneratorUnavailableException
                && !$exception instanceof RecipeGeneratorNotConfiguredException;
            $this->dinners->fail($id, $readable ? $exception->getMessage() : null);

            throw $exception;
        }

        // Without this, the household would see nothing happen and the phone would ask again, forever.
        if ([] === array_filter($result['recipes'], static fn (array $recipe): bool => self::canBeCooked($recipe['plan']))) {
            $this->dinners->fail($id, 'Les plats trouvés demandaient plus que ce que vous avez.');

            return $this->view($household);
        }

        $this->dinners->complete($id, array_map(
            static fn (array $recipe): array => array_diff_key($recipe, ['plan' => true]),
            $result['recipes'],
        ));

        return $this->view($household);
    }

    private function viewOf(Household $household, ?Dinner $dinner): DinnerView
    {
        if (null === $dinner || $dinner->getDate()->format('Y-m-d') !== (new \DateTimeImmutable())->format('Y-m-d')) {
            return new DinnerView(DinnerState::None);
        }

        return match ($dinner->getState()) {
            DinnerState::Ready => $this->ready($household, $dinner),
            DinnerState::Cooked => new DinnerView(DinnerState::Cooked, cookedName: $dinner->getCookedName()),
            DinnerState::Preparing => new DinnerView(
                $dinner->getStartedAt() < new \DateTimeImmutable(self::ABANDONED_AFTER) ? DinnerState::None : DinnerState::Preparing,
            ),
            DinnerState::Failed => $dinner->getStartedAt() < new \DateTimeImmutable(self::FAILURE_FORGOTTEN_AFTER)
                ? new DinnerView(DinnerState::None)
                : new DinnerView(DinnerState::Failed, failure: $dinner->getFailure()),
            DinnerState::None => new DinnerView(DinnerState::None),
        };
    }

    private function ready(Household $household, Dinner $dinner): DinnerView
    {
        $guard = $this->guards->for($household);
        $strict = $household->getStrictExclusionLabels();
        $sure = [];
        $toCheck = [];

        foreach ($dinner->getRecipes() as $index => $recipe) {
            $idea = ['index' => $index, 'recipe' => $recipe, 'plan' => $this->planner->plan($guard, $strict, $household, $recipe)];

            if (!self::canBeCooked($idea['plan'])) {
                continue;
            }

            if (RecipePlanStatus::Ready === $idea['plan']->status) {
                $sure[] = $idea;
            } else {
                $toCheck[] = $idea;
            }
        }

        $ideas = [...$sure, ...$toCheck];

        return [] === $ideas
            ? new DinnerView(DinnerState::None)
            : new DinnerView(DinnerState::Ready, (string) $dinner->getId(), $ideas);
    }

    /** Short of an ingredient, renamed or forbidden since: not a dinner for tonight. */
    private static function canBeCooked(RecipePlan $plan): bool
    {
        return \in_array($plan->status, [RecipePlanStatus::Ready, RecipePlanStatus::SafetyUnknown], true);
    }
}
