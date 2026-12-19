<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/**
 * La cause exacte d'un échec d'appel à un modèle, pour dire modèle par modèle
 * pourquoi il n'a pas répondu.
 */
enum ModelFailure: string
{
    case Quota = 'quota';
    case UnknownModel = 'unknown_model';
    case RejectedParameter = 'rejected_parameter';
    case Timeout = 'timeout';
    case InvalidKey = 'invalid_key';
    case Unavailable = 'unavailable';
    case Unreadable = 'unreadable';
    case Rejected = 'rejected';

    public function label(): string
    {
        return match ($this) {
            self::Quota => 'quota',
            self::UnknownModel => 'modèle inconnu',
            self::RejectedParameter => 'paramètre refusé',
            self::Timeout => 'délai dépassé',
            self::InvalidKey => 'clé refusée',
            self::Unavailable => 'indisponible',
            self::Unreadable => 'réponse inexploitable',
            self::Rejected => 'requête refusée',
        };
    }
}
