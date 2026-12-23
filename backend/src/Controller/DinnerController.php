<?php

declare(strict_types=1);

namespace App\Controller;

use App\Http\ApiPresenter;
use App\Http\JsonPayload;
use App\Http\ModelCall;
use App\Http\RecipeRequestReader;
use App\Http\RequestContext;
use App\Service\Dinner\DinnerService;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

#[Route('/api/dinner')]
class DinnerController extends AbstractApiController
{
    /** Reads tonight's dinner. Calls no generator, writes nothing. */
    #[Route('', methods: ['GET'])]
    public function show(RequestContext $context, DinnerService $service, ApiPresenter $presenter): JsonResponse
    {
        return $this->json($presenter->dinner($service->view($context->household())));
    }

    /**
     * Prepares it when there is none, with the body of `POST /recipes/suggest`.
     * Asked twice, it answers what the first call prepared.
     */
    #[Route('', methods: ['POST'])]
    #[ModelCall('recipe_suggestion')]
    public function prepare(
        Request $request,
        RequestContext $context,
        DinnerService $service,
        RecipeRequestReader $reader,
        ApiPresenter $presenter,
    ): JsonResponse {
        // The phone may be put away meanwhile: the others will still want the result.
        ignore_user_abort(true);

        $household = $context->household();

        return $this->json($presenter->dinner(
            $service->prepare($household, $reader->read(JsonPayload::fromRequest($request), $household)),
        ));
    }
}
