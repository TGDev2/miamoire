<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use App\Exception\StockException;

/**
 * Le fournisseur a refusé la requête : clé invalide, requête mal formée,
 * réponse inexploitable. La rejouer ailleurs ne ferait que retarder le seul
 * message qui aide, `FallbackRecipeGenerator` s'arrête donc là.
 *
 * `ApiExceptionListener` la traite comme toute StockException : un 422.
 */
class RecipeGeneratorRejectedException extends StockException implements ModelCallFailure
{
    public function __construct(
        string $message = '',
        private readonly ModelFailure $failure = ModelFailure::Rejected,
        private readonly string $detail = '',
        ?\Throwable $previous = null,
    ) {
        parent::__construct($message, 0, $previous);
    }

    public function failure(): ModelFailure
    {
        return $this->failure;
    }

    public function detail(): string
    {
        return $this->detail;
    }
}
