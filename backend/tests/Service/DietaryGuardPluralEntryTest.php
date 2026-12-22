<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : « Le
 * faux négatif met quelqu'un en danger ». A free entry typed in the
 * plural still excludes the food in the singular.
 */
class DietaryGuardPluralEntryTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function typedForms(): iterable
    {
        yield 'plural entry, singular recipe' => ['fraises', 'Coulis de fraise'];
        yield 'plural entry, one fruit' => ['kiwis', 'Couper 1 kiwi'];
        yield 'plural entry, mushroom soup' => ['champignons', 'Velouté au champignon'];
    }

    #[DataProvider('typedForms')]
    public function testAFreeEntryExcludesTheFoodWhateverItsNumber(string $exclusion, string $text): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), [$exclusion]);

        self::assertNotNull(
            $guard->inspect($text, 'ingrédient'),
            sprintf('free entry missed its own food: « %s » passes « %s »', $text, $exclusion),
        );
    }

    public function testASingularEntryAlreadyFindsThePlural(): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), ['fraise']);

        self::assertNotNull($guard->inspect('Des fraises', 'ingrédient'));
    }
}
