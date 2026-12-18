<?php

declare(strict_types=1);

namespace App\Tests\Integration;

/**
 * Se souvient, pour tout le processus, que la base de test est injoignable.
 *
 * Sans cela, chacun des tests d'intégration retente la connexion et attend son
 * délai avant d'être ignoré. La mémoire vit ici et non dans le trait : une
 * propriété statique d'un trait est distincte pour chaque classe qui l'utilise.
 * Seul un échec est retenu, jamais une réussite.
 */
final class DatabaseAvailability
{
    private static ?string $failure = null;

    public static function failure(): ?string
    {
        return self::$failure;
    }

    public static function remember(string $message): void
    {
        self::$failure ??= $message;
    }

    public static function reset(): void
    {
        self::$failure = null;
    }
}
