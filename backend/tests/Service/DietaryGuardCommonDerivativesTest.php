<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : un
 * allergène ne se nomme presque jamais par son nom, `Allergen` traduit les
 * dérivés, et le faux négatif met quelqu'un en danger. Des fromages et des
 * pâtes courants doivent donc être reconnus comme lait et gluten.
 */
class DietaryGuardCommonDerivativesTest extends TestCase
{
    private function guard(string ...$exclusions): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), array_values($exclusions));
    }

    /** @return iterable<string, array{string}> */
    public static function commonCheeses(): iterable
    {
        foreach (['Brie', 'Reblochon', 'Gouda', 'Burrata', 'Munster'] as $cheese) {
            yield $cheese => [$cheese];
        }
    }

    #[DataProvider('commonCheeses')]
    public function testACommonCheeseIsFoundByAMilkExclusion(string $food): void
    {
        $violation = $this->guard('lait')->inspect(sprintf('Ajouter 200 g de %s', $food), 'ingrédient');

        self::assertNotNull($violation, sprintf('fromage courant non reconnu comme lait : %s', $food));
    }

    /** @return iterable<string, array{string}> */
    public static function commonPastas(): iterable
    {
        foreach (['Penne', 'Fusilli', 'Coquillettes', 'Nouilles'] as $pasta) {
            yield $pasta => [$pasta];
        }
    }

    #[DataProvider('commonPastas')]
    public function testACommonPastaIsFoundByAGlutenExclusion(string $food): void
    {
        $violation = $this->guard('gluten')->inspect(sprintf('Faire cuire des %s', $food), 'étape');

        self::assertNotNull($violation, sprintf('pate courante non reconnue comme gluten : %s', $food));
    }
}
