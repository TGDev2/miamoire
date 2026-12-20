<?php

declare(strict_types=1);

namespace App\Tests\Service\Food;

use App\Enum\Allergen;
use App\Enum\ProductTrait;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Le lexique des épices et sa règle de reconnaissance, au-delà des exemples du
 * contrat : une règle de classement ne se valide pas sur des exemples choisis,
 * elle se vérifie sur de vrais libellés de stock qui n'en sont pas.
 */
class SpiceLexiconTest extends TestCase
{
    private static function recognizer(): SpiceRecognizer
    {
        $normalizer = new TextNormalizer();

        return new SpiceRecognizer(new FoodTermMatcher($normalizer), $normalizer, new SpiceLexicon());
    }

    /**
     * De vrais libellés du stock qui ne sont pas des épices : ceux du jeu de
     * vérification de la chaîne de modèles (`resources/chain-check/recipe-stock.json`),
     * ceux des tests de `tests/Service/Food/` et d'`IngredientKeyGeneratorTest`, et
     * des produits qui CONTIENNENT un nom d'épice.
     *
     * @return iterable<string, array{string}>
     */
    public static function notSpices(): iterable
    {
        foreach ([
            // resources/chain-check/recipe-stock.json
            'Tomates', 'Œufs', 'Riz basmati', 'Lait demi-écrémé', 'Courgettes',
            'Pâtes (coquillettes)', 'Pois chiches (en conserve)', 'Yaourts nature',
            'Pommes de terre', 'Gruyère râpé',
            // tests/Service/Food/ et IngredientKeyGeneratorTest
            'Blanc de poulet en tranches', 'Beurre doux', 'Carottes en rondelles, Surgelé',
            'Champignons de Paris', 'Crème fraîche épaisse', 'Double concentré de tomates',
            'Emmental râpé', 'Farine de blé T55', 'Haricots verts', 'Jambon blanc',
            'Oignons émincés', 'Pavé de saumon', 'Poireaux émincés surgelés', 'Mangue au sirop',
            'Gratin de courgettes', 'Lentilles', 'Petits pois', 'Mozzarella',
            // Un nom d'épice dans un produit qui n'en est pas une
            'Sucre vanillé', 'Yaourt à la vanille', 'Poulet tandoori', 'Sauce curry',
            'Pâte de curry rouge', 'Moutarde à l\'ancienne', 'Thym frais', 'Basilic frais',
            'Menthe', 'Ciboulette', 'Aneth', 'Gingembre', 'Ail', 'Gros sel', 'Fleur de sel',
            'Huile pimentée', 'Chorizo au piment d\'Espelette', 'Pain d\'épices', 'Biscuits à la cannelle',
        ] as $label) {
            yield $label => [$label];
        }
    }

    #[DataProvider('notSpices')]
    public function testARealLabelThatIsNotASpiceIsNotRecognized(string $label): void
    {
        self::assertNull(self::recognizer()->recognize($label), sprintf('« %s » n\'est pas une épice.', $label));
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function spices(): iterable
    {
        yield 'clous de girofle' => ['Clous de girofle', 'clou-de-girofle', 'spice'];
        yield 'coriandre sechee' => ['Coriandre séchée', 'coriandre', 'herb'];
        yield 'graines de coriandre' => ['Graines de coriandre', 'graines-de-coriandre', 'spice'];
        yield 'cumin noir' => ['Cumin noir', 'graines-de-nigelle', 'spice'];
        yield 'piment en poudre' => ['Piment en poudre', 'piment', 'spice'];
        yield 'gingembre moulu' => ['Gingembre moulu bio', 'gingembre', 'spice'];
        yield 'ciboulette lyophilisee' => ['Ciboulette lyophilisée', 'ciboulette', 'herb'];
        yield 'feuilles de laurier' => ['Feuilles de laurier', 'laurier', 'herb'];
        yield 'feuilles de curry' => ['Feuilles de curry', 'feuilles-de-curry', 'herb'];
        yield 'curry' => ['Curry madras', 'curry', 'blend'];
        yield 'sel de celeri' => ['Sel de céleri', 'sel-de-celeri', 'blend'];
        yield 'poivre noir moulu 50 g' => ['Poivre noir moulu 50 g', 'poivre-noir', 'spice'];
        yield 'quatre epices' => ['4 épices', 'quatre-epices', 'blend'];
    }

    #[DataProvider('spices')]
    public function testASpiceIsRecognized(string $label, string $id, string $kind): void
    {
        $entry = self::recognizer()->recognize($label);

        self::assertNotNull($entry, sprintf('« %s » doit être reconnu.', $label));
        self::assertSame($id, $entry['id']);
        self::assertSame($kind, $entry['kind']);
    }

    public function testAFreshLeafHerbIsASpiceWhenTheVariantIsMarkedDried(): void
    {
        self::assertNull(self::recognizer()->recognize('Persil'));
        self::assertSame('persil', self::recognizer()->recognize('Persil', [ProductTrait::Dried])['id'] ?? null);
    }

    public function testTheLexiconIsLargeAndConsistent(): void
    {
        $entries = (new SpiceLexicon())->entries();
        $ids = array_column($entries, 'id');

        self::assertGreaterThanOrEqual(45, count($entries));
        self::assertSame($ids, array_values(array_unique($ids)), 'Chaque id est unique.');

        $normalizer = new TextNormalizer();
        $owners = [];
        foreach ($entries as $entry) {
            self::assertContains($entry['kind'], ['spice', 'herb', 'blend'], $entry['id']);
            self::assertNotEmpty($entry['pairsWith'], $entry['id'].' : associations');
            self::assertNotEmpty($entry['substitutes'], $entry['id'].' : substituts');

            foreach ($entry['substitutes'] as $substitute) {
                self::assertContains($substitute, $ids, sprintf('%s : le substitut %s n\'existe pas.', $entry['id'], $substitute));
                self::assertNotSame($entry['id'], $substitute);
            }

            foreach ([$entry['label'], ...$entry['synonyms']] as $term) {
                $key = $normalizer->toWords($term);
                self::assertArrayNotHasKey($key, $owners, sprintf('« %s » appartient déjà à %s.', $key, $owners[$key] ?? ''));
                $owners[$key] = $entry['id'];
            }
        }
    }

    /**
     * Chaque allergène que le lexique attribue à un mélange est trouvé par le
     * contrôle d'exclusion sur le nom de ce mélange : les deux savoirs ne divergent pas.
     */
    public function testEveryAllergenOfABlendIsCaughtByTheGuard(): void
    {
        $checked = 0;
        foreach ((new SpiceLexicon())->entries() as $entry) {
            foreach ($entry['allergens'] as $allergen) {
                foreach ([$entry['label'], ...$entry['synonyms']] as $term) {
                    $guard = new DietaryGuard(new TextNormalizer(), [$allergen->label()]);
                    self::assertNotNull(
                        $guard->inspect('Ajouter une pincée de '.$term, 'étape'),
                        sprintf('« %s » doit être écarté par l\'exclusion « %s ».', $term, $allergen->label()),
                    );
                    ++$checked;
                }
            }
        }

        self::assertGreaterThan(10, $checked);
    }

    public function testTheLexiconLinksTheBlendsCoveredToday(): void
    {
        $lexicon = new SpiceLexicon();

        self::assertSame([Allergen::Sesame], $lexicon->find('gomasio')['allergens'] ?? null);
        self::assertSame([Allergen::Mustard], $lexicon->find('graines-de-moutarde')['allergens'] ?? null);
        self::assertSame([Allergen::Celery], $lexicon->find('sel-de-celeri')['allergens'] ?? null);
        self::assertSame([Allergen::Celery], $lexicon->find('graines-de-celeri')['allergens'] ?? null);
    }

    public function testDukkahIsAlsoCaughtByATreeNutExclusion(): void
    {
        self::assertNotNull((new DietaryGuard(new TextNormalizer(), [Allergen::TreeNut->label()]))->inspect('Parsemer de dukkah', 'étape'));
    }
}
