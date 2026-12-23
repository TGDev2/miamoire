<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : the
 * name of an excluded family and its everyday members are found in a recipe,
 * and what merely looks like them is not.
 *
 * Every counter-example is paired with the real food it resembles: a guard that
 * finds nothing at all would otherwise satisfy it.
 */
class DietaryGuardFamilyCoverageTest extends TestCase
{
    private function guard(string $exclusion): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), [$exclusion]);
    }

    private function assertFound(string $exclusion, string $text): void
    {
        self::assertNotNull(
            $this->guard($exclusion)->inspect($text, 'étape'),
            sprintf('Aliment exclu non trouvé : « %s » accepté malgré l\'exclusion « %s ».', $text, $exclusion),
        );
    }

    private function assertNothingFound(string $exclusion, string $text): void
    {
        self::assertNull(
            $this->guard($exclusion)->inspect($text, 'étape'),
            sprintf('Contre-exemple pris à tort pour l\'aliment exclu : « %s » écarté par « %s ».', $text, $exclusion),
        );
    }

    /** Positive witness of the helpers, on foods the guard already tells apart. */
    public function testTheHelpersTellAKnownFoodFromANeutralText(): void
    {
        $this->assertFound('poisson', 'Dos de cabillaud au four');
        $this->assertNothingFound('poisson', 'Faire bouillir de l\'eau');
    }

    // --- The name of the family ----------------------------------------------

    /** @return iterable<string, array{string, string}> */
    public static function familyNames(): iterable
    {
        yield 'fruits a coque' => ['Fruits à coque', 'Mélange de fruits à coque'];
        yield 'mollusques' => ['Mollusques', 'Cocktail de mollusques'];
        yield 'crustaces / fruits de mer' => ['Crustacés', 'Risotto aux fruits de mer'];
        yield 'mollusques / fruits de mer' => ['Mollusques', 'Risotto aux fruits de mer'];
        yield 'porc / cochon' => ['Porc', 'Sauté de cochon'];
        yield 'cochon / cochon' => ['cochon', 'Sauté de cochon'];
        yield 'oleagineux' => ['oléagineux', 'Mélange d\'oléagineux'];
        yield 'lait / produit laitier' => ['Lait et produits laitiers', 'Ajouter un produit laitier'];
        yield 'alcool' => ['Alcool', 'Un peu d\'alcool'];
    }

    #[DataProvider('familyNames')]
    public function testTheNameOfAnExcludedFamilyIsFound(string $exclusion, string $text): void
    {
        $this->assertFound($exclusion, $text);
    }

    // --- Everyday members of a family ----------------------------------------

    /** @return iterable<string, array{string, string}> */
    public static function fishSpecies(): iterable
    {
        yield 'eglefin' => ['églefin', 'églefins'];
        yield 'merlan' => ['merlan', 'merlans'];
        yield 'lotte' => ['lotte', 'lottes'];
        yield 'morue' => ['morue', 'morues'];
        yield 'fletan' => ['flétan', 'flétans'];
        yield 'limande' => ['limande', 'limandes'];
        yield 'turbot' => ['turbot', 'turbots'];
        yield 'rouget' => ['rouget', 'rougets'];
        yield 'haddock' => ['haddock', 'haddocks'];
        yield 'tilapia' => ['tilapia', 'tilapias'];
    }

    #[DataProvider('fishSpecies')]
    public function testAFishSpeciesIsFoundInTheSingularAndInThePlural(string $singular, string $plural): void
    {
        $this->assertFound('poisson', sprintf('Filet de %s', $singular));
        $this->assertFound('poisson', sprintf('Préparer les %s', $plural));
    }

    /** @return iterable<string, array{string, string}> */
    public static function shellfishAndSesame(): iterable
    {
        yield 'crustaces / scampis' => ['crustacés', 'Scampis à l\'ail'];
        yield 'mollusques / petoncles' => ['mollusques', 'Poêlée de pétoncles'];
        yield 'mollusques / chipirons' => ['mollusques', 'Chipirons à la plancha'];
        yield 'sesame / houmous' => ['sésame', 'Tartine de houmous'];
        yield 'sesame / hoummous' => ['sésame', 'Hoummous maison'];
    }

    #[DataProvider('shellfishAndSesame')]
    public function testAnEverydayShellfishOrSesameFoodIsFound(string $exclusion, string $text): void
    {
        $this->assertFound($exclusion, $text);
    }

    /** @return iterable<string, array{string, string}> */
    public static function curedMeats(): iterable
    {
        foreach (['porc', 'Viande (végétarien)'] as $exclusion) {
            foreach (['Pizza au salami', 'Focaccia à la mortadelle', 'Melon au prosciutto'] as $text) {
                yield sprintf('%s / %s', $exclusion, $text) => [$exclusion, $text];
            }
        }
    }

    #[DataProvider('curedMeats')]
    public function testACuredMeatIsFound(string $exclusion, string $text): void
    {
        $this->assertFound($exclusion, $text);
    }

    // --- What must not be found ----------------------------------------------

    /**
     * The counter-example, then the real food that must still be found.
     *
     * @return iterable<string, array{string, string, string, string}>
     */
    public static function counterExamples(): iterable
    {
        // A word that names a diet is not a food.
        $meat = ['Viande (végétarien)', 'Pizza au salami'];
        yield 'viande / gratin vegetarien' => ['Viande (végétarien)', 'Gratin végétarien', ...$meat];
        yield 'viande / option vegetarienne' => ['Viande (végétarien)', 'Option végétarienne', ...$meat];

        // A denied family is absent from the dish.
        $dairy = ['Lait et produits laitiers', 'Ajouter un produit laitier'];
        yield 'lait / sans produit laitier' => ['lait', 'Dessert sans produit laitier', ...$dairy];
        yield 'lait / sans produits laitiers' => ['lait', 'Dessert sans produits laitiers', ...$dairy];
        yield 'lait / produit non laitier' => ['lait', 'Crème végétale, produit non laitier', ...$dairy];
        yield 'crustaces / sans fruits de mer' => ['Crustacés', 'Paella sans fruits de mer', 'Crustacés', 'Risotto aux fruits de mer'];
        yield 'mollusques / sans fruits de mer' => ['Mollusques', 'Paella sans fruits de mer', 'Mollusques', 'Risotto aux fruits de mer'];

        $nuts = ['Fruits à coque', 'Mélange de fruits à coque'];
        yield 'fruits a coque / sans fruits a coque' => ['Fruits à coque', 'Gâteau sans fruits à coque', ...$nuts];

        // The known look-alikes stay accepted once the family name is searched.
        yield 'fruits a coque / oeuf a la coque' => ['Fruits à coque', 'Oeuf à la coque', ...$nuts];
        yield 'fruits a coque / noix de coco' => ['Fruits à coque', 'Râper la noix de coco', ...$nuts];
        yield 'mollusques / fruits a coque' => ['Mollusques', 'Mélange de fruits à coque', 'Mollusques', 'Cocktail de mollusques'];
        yield 'mollusques / oeuf a la coque' => ['Mollusques', 'Oeuf à la coque', 'Mollusques', 'Cocktail de mollusques'];
        yield 'lait / lait de coco' => ['lait', 'Verser le lait de coco', ...$dairy];
        yield 'alcool / vinaigre d alcool' => ['Alcool', 'Un trait de vinaigre d\'alcool', 'Alcool', 'Un peu d\'alcool'];

        // The look-alikes of the everyday members.
        yield 'poisson / turbotiere' => ['poisson', 'Cuire dans une turbotière', 'poisson', 'Filet de turbot'];
        yield 'porc / salami de dinde' => ['porc', 'Salami de dinde', 'porc', 'Pizza au salami'];
        yield 'porc / salami de volaille' => ['porc', 'Salami de volaille', 'porc', 'Pizza au salami'];
        yield 'porc / mortadelle de dinde' => ['porc', 'Mortadelle de dinde', 'porc', 'Focaccia à la mortadelle'];
        yield 'porc / mortadelle de volaille' => ['porc', 'Mortadelle de volaille', 'porc', 'Focaccia à la mortadelle'];
        yield 'sesame / houmous sans sesame' => ['sésame', 'Houmous sans sésame', 'sésame', 'Tartine de houmous'];
    }

    #[DataProvider('counterExamples')]
    public function testACounterExampleIsAcceptedWhileTheRealFoodIsFound(
        string $exclusion,
        string $counterExample,
        string $realExclusion,
        string $realFood,
    ): void {
        $this->assertNothingFound($exclusion, $counterExample);
        $this->assertFound($realExclusion, $realFood);
    }

    public function testAPoultrySalamiIsStillMeat(): void
    {
        $this->assertFound('Viande (végétarien)', 'Salami de dinde');
    }
}
