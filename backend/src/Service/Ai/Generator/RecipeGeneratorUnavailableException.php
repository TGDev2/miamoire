<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use App\Exception\StockException;

/**
 * Le fournisseur n'a pas pu répondre : quota épuisé, panne, réseau, délai, ou
 * modèle inconnu ou retiré.
 *
 * Distinct d'un refus de la requête (`RecipeGeneratorRejectedException`) : une
 * clé invalide échouera identiquement partout, alors que celle-ci dit seulement
 * « pas ici, pas maintenant ». Un modèle inconnu en fait partie : un autre
 * modèle de la chaîne peut répondre, et un retrait sans préavis ne doit pas
 * couper l'onglet Cuisiner. C'est cette nuance qui autorise
 * `FallbackRecipeGenerator` à passer à la tentative suivante — la confondre
 * avec une erreur fatale faisait de tout dépassement de quota une impasse.
 *
 * Étend `StockException` pour que le message reste celui que l'application
 * affiche, mais `ApiExceptionListener` lui réserve un 503 : un 422 la noierait
 * parmi les erreurs de saisie.
 */
class RecipeGeneratorUnavailableException extends StockException implements ModelCallFailure
{
    public function __construct(
        string $message = '',
        private readonly ModelFailure $failure = ModelFailure::Unavailable,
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
