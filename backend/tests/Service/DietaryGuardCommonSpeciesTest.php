<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : an
 * allergen is almost never written by its own name, and `App\Enum\Allergen`
 * translates it. The species and cured meats of an ordinary shop are known.
 */
class DietaryGuardCommonSpeciesTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function commonNames(): iterable
    {
        yield 'haddock' => ['poisson', 'Dos d\'églefin au four'];
        yield 'whiting' => ['poisson', 'Filet de merlan pané'];
        yield 'monkfish' => ['poisson', 'Lotte à l\'armoricaine'];
        yield 'cod' => ['poisson', 'Brandade de morue'];
        yield 'halibut' => ['poisson', 'Pavé de flétan'];
        yield 'scampi' => ['crustacés', 'Scampis à l\'ail'];
        yield 'small scallops' => ['mollusques', 'Poêlée de pétoncles'];
        yield 'hummus' => ['sésame', 'Tartine de houmous'];
        yield 'salami' => ['porc', 'Pizza au salami'];
        yield 'mortadella' => ['porc', 'Focaccia à la mortadelle'];
    }

    #[DataProvider('commonNames')]
    public function testACommonFoodOfAnExcludedFamilyIsRecognised(string $exclusion, string $text): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), [$exclusion]);

        self::assertNotNull(
            $guard->inspect($text, 'titre'),
            sprintf('common food of an excluded family not recognised: « %s » passes « %s »', $text, $exclusion),
        );
    }

    public function testAKnownSpeciesIsAlreadyRecognised(): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), ['poisson']);

        self::assertNotNull($guard->inspect('Dos de cabillaud au four', 'titre'));
    }
}
