<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Enum\ProductTrait;
use App\Enum\StorageLocation;
use App\Service\Food\FoodTermMatcher;
use App\Service\Freshness\ShelfLifeEstimator;
use App\Service\ProductTraitDetector;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * A can kept in the pantry keeps like a can, even when its name is a fresh food.
 *
 * "Haricots verts en conserve" received the 5 days of fresh green beans and
 * came back "to check" five days after the purchase. Only an unambiguous
 * signal (conserve, appertisé, the receipt abbreviation CONS) overrides the
 * name, and only in the pantry: "bocal", "en boîte" and "séché" also describe
 * eggs, camembert, foie gras or a dry sausage, and erring long makes someone
 * eat a food that is no longer good.
 */
class ShelfLifeEstimatorCannedPantryTest extends TestCase
{
    private ShelfLifeEstimator $estimator;
    private ProductTraitDetector $detector;

    protected function setUp(): void
    {
        $normalizer = new TextNormalizer();

        $this->estimator = new ShelfLifeEstimator($normalizer, new FoodTermMatcher($normalizer));
        $this->detector = new ProductTraitDetector($normalizer);
    }

    /** @return iterable<string, array{string}> */
    public static function unambiguousCansInThePantry(): iterable
    {
        yield 'Haricots verts en conserve' => ['Haricots verts en conserve'];
        yield 'Tomates pelées en conserve' => ['Tomates pelées en conserve'];
        yield 'Tomates pelées appertisées' => ['Tomates pelées appertisées'];
        yield 'CONS HARICOTS VERTS' => ['CONS HARICOTS VERTS'];
    }

    #[DataProvider('unambiguousCansInThePantry')]
    public function testAnUnambiguousCanInThePantryKeepsLikeACan(string $name): void
    {
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Pantry);

        self::assertSame(730, $estimate->days);
        self::assertSame('trait', $estimate->source);
        self::assertSame('en conserve', $estimate->matched);
    }

    public function testTheCategoryCarriesTheSameSignal(): void
    {
        $estimate = $this->estimator->estimate('Haricots verts', 'Conserves', [ProductTrait::Canned], StorageLocation::Pantry);

        self::assertSame(730, $estimate->days);
        self::assertSame('trait', $estimate->source);
    }

    /** @return iterable<string, array{string, int, string}> */
    public static function cansInTheFridge(): iterable
    {
        yield 'Haricots verts en conserve' => ['Haricots verts en conserve', 5, 'haricot vert'];
        yield 'Tomates pelées en conserve' => ['Tomates pelées en conserve', 7, 'tomate'];
    }

    #[DataProvider('cansInTheFridge')]
    public function testNothingChangesInTheFridge(string $name, int $days, string $matched): void
    {
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Fridge);

        self::assertSame($days, $estimate->days);
        self::assertSame('food', $estimate->source);
        self::assertSame($matched, $estimate->matched);
    }

    /** @return iterable<string, array{string}> */
    public static function cansInTheFreezer(): iterable
    {
        yield 'Haricots verts en conserve' => ['Haricots verts en conserve'];
        yield 'Tomates pelées en conserve' => ['Tomates pelées en conserve'];
    }

    #[DataProvider('cansInTheFreezer')]
    public function testTheFreezerStillDecides(string $name): void
    {
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Freezer);

        self::assertSame(180, $estimate->days);
        self::assertSame('location', $estimate->source);
    }

    /** @return iterable<string, array{string, int, string}> */
    public static function ambiguousNamesInThePantry(): iterable
    {
        yield 'Œufs en boîte' => ['Œufs en boîte', 21, 'oeuf'];
        yield 'Camembert en boîte' => ['Camembert en boîte', 14, 'camembert'];
        yield 'Saucisse sèche' => ['Saucisse sèche', 2, 'saucisse'];
        yield 'Abricots séchés' => ['Abricots séchés', 3, 'abricot'];
        yield 'Haricots verts en bocal' => ['Haricots verts en bocal', 5, 'haricot vert'];
    }

    #[DataProvider('ambiguousNamesInThePantry')]
    public function testAnAmbiguousSignalKeepsTheDurationOfTheName(string $name, int $days, string $matched): void
    {
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Pantry);

        self::assertSame($days, $estimate->days);
        self::assertSame('food', $estimate->source);
        self::assertSame($matched, $estimate->matched);
    }

    public function testTheWordWithoutTheTraitIsNotEnough(): void
    {
        $estimate = $this->estimator->estimate('Haricots verts en conserve', null, [], StorageLocation::Pantry);

        self::assertSame(5, $estimate->days);
        self::assertSame('food', $estimate->source);
    }

    public function testTheTraitWithoutTheWordIsNotEnough(): void
    {
        $estimate = $this->estimator->estimate('Haricots verts', null, [ProductTrait::Canned], StorageLocation::Pantry);

        self::assertSame(5, $estimate->days);
        self::assertSame('food', $estimate->source);
    }

    /** @return iterable<string, array{StorageLocation}> */
    public static function foieGrasInAJarLocations(): iterable
    {
        yield 'pantry' => [StorageLocation::Pantry];
        yield 'fridge' => [StorageLocation::Fridge];
    }

    /** "bocal" made it a can for two years: a half-cooked foie gras keeps two weeks. */
    #[DataProvider('foieGrasInAJarLocations')]
    public function testHalfCookedFoieGrasInAJarKeepsTwoWeeks(StorageLocation $location): void
    {
        $name = 'Foie gras mi-cuit en bocal';
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), $location);

        self::assertSame(14, $estimate->days);
        self::assertSame('food', $estimate->source);
        self::assertSame('foie gras', $estimate->matched);
    }

    public function testCannedFoieGrasInThePantryKeepsLikeACan(): void
    {
        $name = 'Foie gras entier en conserve';
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Pantry);

        self::assertSame(730, $estimate->days);
        self::assertSame('trait', $estimate->source);
    }

    public function testCannedTunaInThePantryIsUnchanged(): void
    {
        $name = 'Thon en conserve';
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Pantry);

        self::assertSame(730, $estimate->days);
        self::assertSame('trait', $estimate->source);
    }

    public function testTheDurationAfterOpeningIsUnchanged(): void
    {
        $name = 'Haricots verts en conserve';
        $estimate = $this->estimator->estimateAfterOpening($name, null, $this->detector->detect($name), StorageLocation::Fridge);

        self::assertNotNull($estimate);
        self::assertSame(3, $estimate->days);
        self::assertSame('trait', $estimate->source);
        self::assertSame('en conserve', $estimate->matched);
    }

    public function testTheExplanationNamesTheCan(): void
    {
        $name = 'Haricots verts en conserve';
        $estimate = $this->estimator->estimate($name, null, $this->detector->detect($name), StorageLocation::Pantry);

        self::assertSame('Environ 24 mois : produit en conserve.', $estimate->explanation());
    }

    public function testTheDetectorReturnsTheSameTraitsAsBefore(): void
    {
        self::assertSame([ProductTrait::Canned, ProductTrait::Precooked], $this->detector->detect('CONS.THON HV 3X80G'));
        self::assertNotContains(ProductTrait::Canned, $this->detector->detect('Consommé de volaille'));
        self::assertNotContains(ProductTrait::Canned, $this->detector->detect('Œufs frais, boîte de 6'));
    }

    public function testTheReadmeDescribesTheRule(): void
    {
        $section = $this->readmeSection('## Plusieurs dates, et les aliments qui n\'en ont aucune');

        foreach (['appertisé', 'bocal', 'en boîte'] as $word) {
            self::assertTrue(
                str_contains($section, $word),
                sprintf('The README section on foods without a printed date does not mention "%s".', $word),
            );
        }
    }

    /** The README section that starts at `$heading`, up to the next level-2 heading. */
    private function readmeSection(string $heading): string
    {
        $readme = file_get_contents(dirname(__DIR__, 3).'/README.md');
        self::assertIsString($readme, 'README.md cannot be read from the repository root.');

        $start = strpos($readme, $heading);
        self::assertNotFalse($start, sprintf('README.md has no section "%s".', $heading));

        $rest = substr($readme, $start + strlen($heading));
        $end = preg_match('/^## /m', $rest, $match, PREG_OFFSET_CAPTURE) ? $match[0][1] : strlen($rest);

        return substr($rest, 0, $end);
    }
}
