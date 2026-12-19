<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/**
 * L'heure de la chaîne de modèles, en secondes, monotone (jamais en arrière).
 *
 * Injectable pour que les tests simulent un modèle lent sans attendre : une
 * horloge factice avance d'autant que le faux modèle « met » à répondre.
 */
interface ChainClock
{
    public function now(): float;
}
