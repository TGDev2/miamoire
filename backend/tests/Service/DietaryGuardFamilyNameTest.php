<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : « Une
 * recette qui touche un aliment exclu est écartée ». A recipe that writes the
 * very words the household excluded touches the excluded food.
 */
class DietaryGuardFamilyNameTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function familyNames(): iterable
    {
        yield 'fruits de mer' => ['fruits de mer', 'Risotto aux fruits de mer'];
        yield 'cochon' => ['cochon', 'Sauté de cochon'];
        yield 'oléagineux' => ['oléagineux', 'Mélange d\'oléagineux'];
        yield 'fruits à coque' => ['fruits à coque', 'Mélange de fruits à coque'];
        yield 'mollusques' => ['mollusques', 'Cocktail de mollusques'];
    }

    #[DataProvider('familyNames')]
    public function testARecipeNamingTheExcludedFamilyIsRefused(string $exclusion, string $text): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), [$exclusion]);

        self::assertNotNull(
            $guard->inspect($text, 'titre'),
            sprintf('excluded name not found in recipe: « %s » passes « %s »', $text, $exclusion),
        );
    }
}
