<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Enum\Allergen;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : un
 * faux négatif met quelqu'un en danger, un faux positif pousse à désactiver le
 * contrôle. Chaque famille d'`Allergen` est vérifiée ici, ainsi que la règle
 * « sans X » : seul le nom de toute la famille excuse le mot qui précède.
 */
class DietaryGuardFamiliesTest extends TestCase
{
    private function guard(string ...$exclusions): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), array_values($exclusions));
    }

    private function assertFound(string $exclusion, string $text, string $message): void
    {
        self::assertNotNull($this->guard($exclusion)->inspect($text, 'étape'), $message);
    }

    private function assertNothingFound(string $exclusion, string $text, string $message): void
    {
        self::assertNull($this->guard($exclusion)->inspect($text, 'étape'), $message);
    }

    // --- « lactose » saisi par le foyer --------------------------------------

    public function testALactoseExclusionAcceptsLactoseFreeMilk(): void
    {
        $this->assertNothingFound(
            'lactose',
            'Verser 20 cl de lait sans lactose',
            'Le foyer qui a saisi « lactose » doit pouvoir utiliser un lait sans lactose.',
        );
    }

    public function testALactoseExclusionStillFindsCheese(): void
    {
        $this->assertFound(
            'lactose',
            'Ajouter le fromage râpé',
            'L\'exclusion « lactose » doit toujours trouver le fromage.',
        );
    }

    // --- « sans T » où T ne nomme qu'un membre de la famille -----------------

    /** @return iterable<string, array{string, string}> */
    public static function memberNegations(): iterable
    {
        yield 'porc / jambon sans couenne' => ['porc', 'Jambon sans couenne'];
        yield 'fruits a coque / praline sans noisettes' => ['Fruits à coque', 'Praliné sans noisettes'];
        yield 'fruits a coque / gateau aux noisettes sans noix' => ['Fruits à coque', 'Gâteau aux noisettes sans noix'];
        yield 'gluten / pain sans ble' => ['gluten', 'pain sans blé'];
    }

    #[DataProvider('memberNegations')]
    public function testAMemberNegationDoesNotExcuseThePrecedingWord(string $exclusion, string $text): void
    {
        $this->assertFound(
            $exclusion,
            $text,
            sprintf('« sans » suivi d\'un simple membre de la famille excuse à tort le mot qui précède : « %s » non trouvé par « %s ».', $text, $exclusion),
        );
    }

    // --- Non-régression : un « sans » qui excuse vraiment --------------------

    /** @return iterable<string, array{string, string}> */
    public static function genuineFreeFromMentions(): iterable
    {
        yield 'lait / brownie sans beurre' => ['lait', 'Brownie sans beurre'];
        yield 'gluten / pain sans gluten' => ['gluten', 'pain sans gluten'];
        yield 'gluten / penne sans gluten' => ['gluten', 'penne sans gluten'];
        yield 'oeufs / mayonnaise sans oeuf' => ['Œufs', 'Mayonnaise sans œuf'];
        yield 'alcool / biere sans alcool' => ['alcool', 'bière sans alcool'];
        yield 'arachides / sauce sans cacahuetes' => ['Arachides', 'sauce sans cacahuètes'];
        yield 'lait et produits laitiers / chocolat sans lait' => ['Lait et produits laitiers', 'chocolat sans lait'];
        yield 'brocoli / gratin sans brocoli' => ['brocoli', 'gratin sans brocoli'];
    }

    #[DataProvider('genuineFreeFromMentions')]
    public function testAGenuineFreeFromMentionIsNotAViolation(string $exclusion, string $text): void
    {
        $this->assertNothingFound(
            $exclusion,
            $text,
            sprintf('La mention « sans » n\'excuse plus le texte « %s » pour l\'exclusion « %s ».', $text, $exclusion),
        );
    }

    // --- Dérivés courants du lait et du gluten -------------------------------

    /** @return iterable<string, array{string}> */
    public static function dairyFoods(): iterable
    {
        foreach ([
            'Brie', 'Reblochon', 'Gouda', 'Burrata', 'Munster', 'chèvre', 'mimolette',
            'cantal', 'tomme', 'gorgonzola', 'pecorino', 'halloumi', 'skyr', 'kéfir',
            'babeurre', 'petit-suisse', 'faisselle', 'maroilles', 'morbier', 'beaufort',
            'provolone', 'scamorza', 'saint-nectaire', 'edam',
        ] as $food) {
            yield $food => [$food];
        }
    }

    #[DataProvider('dairyFoods')]
    public function testADairyFoodIsFoundByAMilkExclusion(string $food): void
    {
        $this->assertFound(
            'lait',
            sprintf('Ajouter 200 g de %s', $food),
            sprintf('Produit laitier non reconnu comme lait : %s', $food),
        );
    }

    /** @return iterable<string, array{string}> */
    public static function glutenFoods(): iterable
    {
        foreach ([
            'Penne', 'Fusilli', 'Coquillettes', 'Nouilles', 'gnocchi', 'pizza', 'crêpes',
            'farfalle', 'rigatoni', 'linguine', 'tortellini', 'cannelloni', 'fettuccine',
            'ramen', 'udon', 'baguette', 'blinis', 'pita', 'naan', 'focaccia', 'croûtons',
            'biscuits',
        ] as $food) {
            yield $food => [$food];
        }
    }

    #[DataProvider('glutenFoods')]
    public function testAGlutenFoodIsFoundByAGlutenExclusion(string $food): void
    {
        $this->assertFound(
            'gluten',
            sprintf('Faire cuire des %s', $food),
            sprintf('Aliment à base de blé non reconnu comme gluten : %s', $food),
        );
    }

    /** @return iterable<string, array{string, string}> */
    public static function counterExamplesOfTheAdditions(): iterable
    {
        yield 'gluten / nouilles de riz' => ['gluten', 'nouilles de riz'];
        yield 'gluten / nouilles de konjac' => ['gluten', 'nouilles de konjac'];
        yield 'lait / kefir de fruits' => ['lait', 'kéfir de fruits'];
    }

    #[DataProvider('counterExamplesOfTheAdditions')]
    public function testACounterExampleOfAnAdditionIsNotAViolation(string $exclusion, string $text): void
    {
        $this->assertNothingFound(
            $exclusion,
            $text,
            sprintf('Contre-exemple pris à tort pour l\'aliment exclu : « %s » écarté par « %s ».', $text, $exclusion),
        );
    }

    // --- Locutions courantes : « au lieu de », « à la coque » ----------------

    /** @return iterable<string, array{string, string}> */
    public static function commonPhrases(): iterable
    {
        yield 'poisson / riz au lieu de pates' => ['poisson', 'Utiliser du riz au lieu de pâtes'];
        yield 'poisson / au lieu d utiliser' => ['poisson', 'au lieu d\'utiliser de la crème'];
        yield 'mollusques / oeuf a la coque' => ['mollusques', 'Servir un oeuf à la coque'];
        yield 'mollusques / fruits a coque' => ['mollusques', 'un mélange de fruits à coque'];
        yield 'mollusques / coques de macaron' => ['mollusques', 'Garnir les coques de macaron'];
    }

    #[DataProvider('commonPhrases')]
    public function testACommonPhraseIsNotTheExcludedFood(string $exclusion, string $text): void
    {
        $this->assertNothingFound(
            $exclusion,
            $text,
            sprintf('Locution courante prise à tort pour l\'aliment exclu : « %s » écarté par « %s ».', $text, $exclusion),
        );
    }

    /** @return iterable<string, array{string, string}> */
    public static function realFishAndShellfish(): iterable
    {
        yield 'poisson / filet de lieu noir' => ['poisson', 'Filet de lieu noir'];
        yield 'poisson / lieu jaune' => ['poisson', 'Cuire le lieu jaune à la vapeur'];
        yield 'mollusques / coques a feu vif' => ['mollusques', 'Faire ouvrir les coques à feu vif'];
    }

    #[DataProvider('realFishAndShellfish')]
    public function testTheRealFoodBehindAPhraseIsStillFound(string $exclusion, string $text): void
    {
        $this->assertFound(
            $exclusion,
            $text,
            sprintf('L\'aliment réel n\'est plus trouvé : « %s » accepté malgré l\'exclusion « %s ».', $text, $exclusion),
        );
    }

    // --- Chaque famille a des termes, et chacun est trouvé -------------------

    /** @return iterable<string, array{Allergen}> */
    public static function families(): iterable
    {
        foreach (Allergen::cases() as $allergen) {
            yield $allergen->name => [$allergen];
        }
    }

    #[DataProvider('families')]
    public function testEveryFamilyHasTerms(Allergen $allergen): void
    {
        self::assertNotEmpty($allergen->terms(), sprintf('La famille %s n\'a aucun terme recherché.', $allergen->label()));
    }

    /** @return iterable<string, array{Allergen, string}> */
    public static function familyTerms(): iterable
    {
        foreach (Allergen::cases() as $allergen) {
            foreach (array_merge($allergen->terms(), $allergen->strictTerms()) as $term) {
                yield sprintf('%s: %s', $allergen->name, $term) => [$allergen, $term];
            }
        }
    }

    #[DataProvider('familyTerms')]
    public function testEveryTermOfAFamilyIsFoundWrittenAlone(Allergen $allergen, string $term): void
    {
        $this->assertFound(
            $allergen->label(),
            $term,
            sprintf('Le terme « %s » écrit seul n\'est pas trouvé par l\'exclusion « %s ».', $term, $allergen->label()),
        );
    }

    /** @return iterable<string, array{Allergen, string}> */
    public static function namedDerivatives(): iterable
    {
        yield 'Gluten' => [Allergen::Gluten, '200 g de semoule'];
        yield 'Crustacean' => [Allergen::Crustacean, 'crevettes roses'];
        yield 'Egg' => [Allergen::Egg, 'une omelette'];
        yield 'Fish' => [Allergen::Fish, 'pavé de saumon'];
        yield 'Peanut' => [Allergen::Peanut, 'sauce satay'];
        yield 'Soy' => [Allergen::Soy, 'tofu fumé'];
        yield 'Milk' => [Allergen::Milk, 'une noix de beurre'];
        yield 'TreeNut' => [Allergen::TreeNut, 'noisettes concassées'];
        yield 'Celery' => [Allergen::Celery, 'branche de céleri'];
        yield 'Mustard' => [Allergen::Mustard, 'une cuillère de moutarde'];
        yield 'Sesame' => [Allergen::Sesame, 'une cuillère de tahin'];
        yield 'Sulphite' => [Allergen::Sulphite, 'contient des sulfites'];
        yield 'Lupin' => [Allergen::Lupin, 'farine de lupin'];
        yield 'Mollusc' => [Allergen::Mollusc, 'anneaux de calamar'];
        yield 'Pork' => [Allergen::Pork, 'lardons fumés'];
        yield 'Meat' => [Allergen::Meat, 'blanc de poulet'];
        yield 'Alcohol' => [Allergen::Alcohol, 'un verre de vin blanc'];
    }

    #[DataProvider('namedDerivatives')]
    public function testEveryFamilyFindsANamedDerivative(Allergen $allergen, string $text): void
    {
        $this->assertFound(
            $allergen->label(),
            $text,
            sprintf('Dérivé non reconnu : « %s » non trouvé par l\'exclusion « %s ».', $text, $allergen->label()),
        );
    }
}
