<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/** Un échec d'appel à un modèle, avec sa cause et un détail technique. */
interface ModelCallFailure
{
    public function failure(): ModelFailure;

    /** Le statut et l'erreur renvoyés par le fournisseur ; jamais la clé. */
    public function detail(): string;
}
