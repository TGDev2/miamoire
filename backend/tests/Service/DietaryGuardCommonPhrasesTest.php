<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : le
 * faux positif rend le contrôle inutilisable (« moule à gâteau » n'est pas un
 * mollusque). Des locutions courantes sans rapport avec l'aliment exclu ne
 * doivent pas écarter la recette.
 */
class DietaryGuardCommonPhrasesTest extends TestCase
{
    private function guard(string ...$exclusions): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), array_values($exclusions));
    }

    public function testTheFrenchPhraseAuLieuDeIsNotAFish(): void
    {
        $violation = $this->guard('poisson')->inspect('Utiliser du riz au lieu de pâtes', 'étape');

        self::assertNull($violation, 'La locution « au lieu de » ne designe pas le poisson lieu.');
    }

    public function testASoftBoiledEggIsNotAMollusc(): void
    {
        $violation = $this->guard('mollusques')->inspect('Servir un oeuf à la coque', 'étape');

        self::assertNull($violation, 'Un oeuf a la coque ne designe pas un mollusque.');
    }
}
