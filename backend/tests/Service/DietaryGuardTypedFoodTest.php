<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : « Une
 * recette qui touche un aliment exclu est écartée ». An entry that
 * contains the name of a family still excludes the very food that was typed.
 */
class DietaryGuardTypedFoodTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function foodsContainingAFamilyWord(): iterable
    {
        yield 'coconut' => ['noix de coco', 'Ajouter la noix de coco râpée'];
        yield 'coconut milk' => ['lait de coco', 'Verser le lait de coco'];
        yield 'nutmeg' => ['noix de muscade', 'Une pincée de noix de muscade'];
        yield 'two families in one entry' => ['poisson et crustacés', 'Poêler le saumon'];
    }

    #[DataProvider('foodsContainingAFamilyWord')]
    public function testATypedExclusionStillBlocksTheFoodItNames(string $exclusion, string $text): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), [$exclusion]);

        self::assertNotNull(
            $guard->inspect($text, 'étape'),
            sprintf('typed exclusion has no effect: « %s » passes « %s »', $text, $exclusion),
        );
    }
}
