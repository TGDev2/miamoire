<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : le
 * faux négatif met quelqu'un en danger. Seuls les « laits » végétaux sont des
 * exceptions de l'exclusion « lait » (`Allergen::exceptions()`). Un lait de
 * brebis, ou un lait / fromage « sans lactose », contient toujours les
 * protéines du lait : l'exclusion doit le trouver.
 */
class DietaryGuardLactoseFreeMilkTest extends TestCase
{
    private function guard(string ...$exclusions): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), array_values($exclusions));
    }

    public function testSheepMilkIsStillMilk(): void
    {
        $violation = $this->guard('lait')->inspect('Verser 20 cl de lait de brebis dans la casserole', 'étape');

        self::assertNotNull($violation, 'Le lait de brebis reste du lait : l\'exclusion lait doit le trouver.');
    }

    public function testLactoseFreeMilkIsStillMilkForAMilkAllergy(): void
    {
        $violation = $this->guard('lait')->inspect('Verser 20 cl de lait sans lactose dans la casserole', 'étape');

        self::assertNotNull($violation, 'Un lait sans lactose reste du lait : l\'exclusion lait doit le trouver.');
    }

    public function testLactoseFreeCheeseIsStillMilkForAMilkAllergy(): void
    {
        $violation = $this->guard('lait')->inspect('Fromage sans lactose', 'ingrédient');

        self::assertNotNull($violation, 'Un fromage sans lactose reste du lait : l\'exclusion lait doit le trouver.');
    }
}
