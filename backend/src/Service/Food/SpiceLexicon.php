<?php

declare(strict_types=1);

namespace App\Service\Food;

use App\Enum\Allergen;

/**
 * Les épices, herbes séchées et mélanges que le code sait reconnaître.
 *
 * Savoir tenu par le code, comme {@see FoodCutLexicon} : le modèle ne décide ni
 * de ce qui est une épice, ni de ce qu'elle accompagne, ni de ce qui la remplace.
 * Chaque entrée porte :
 *
 * - `id`, stable, et `label`, le libellé français affiché ;
 * - `synonyms` : les autres façons de l'écrire sur un pot ou une liste ;
 * - `kind` : `spice` (graine, écorce, racine, fruit séché), `herb` (feuille
 *   séchée) ou `blend` (mélange) ;
 * - `pairsWith` : des mots d'ingrédients qu'elle accompagne bien ;
 * - `substitutes` : des ids d'autres entrées, du meilleur au moins bon ;
 * - `allergens` : ce qu'un mélange PEUT contenir — un curry contient souvent de
 *   la moutarde, un za'atar du sésame. Les termes correspondants vivent aussi
 *   dans {@see Allergen::terms()}, qui fait foi pour les exclusions ;
 * - `needsDried` : une herbe vendue surtout fraîche (persil, coriandre…) ou un
 *   aliment frais (piment, gingembre) n'est une épice que si le libellé le dit
 *   séché, moulu ou en poudre — voir {@see SpiceRecognizer}.
 *
 * Ajouter une épice, c'est une entrée.
 */
final class SpiceLexicon
{
    public const KIND_SPICE = 'spice';
    public const KIND_HERB = 'herb';
    public const KIND_BLEND = 'blend';

    /**
     * @var list<array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens?: list<Allergen>, needsDried?: bool}>
     */
    private const ENTRIES = [
        // --- Épices moulues et entières ---------------------------------------
        ['id' => 'cumin', 'label' => 'Cumin moulu', 'synonyms' => ['cumin', 'cumin en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['carotte', 'pois chiche', 'lentille', 'agneau', 'boeuf', 'aubergine', 'chou fleur', 'courge'],
            'substitutes' => ['graines-de-cumin', 'carvi', 'graines-de-coriandre', 'ras-el-hanout']],
        ['id' => 'graines-de-cumin', 'label' => 'Graines de cumin', 'synonyms' => ['cumin en grains', 'cumin entier'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['riz', 'lentille', 'pomme de terre', 'chou', 'carotte'],
            'substitutes' => ['cumin', 'carvi', 'graines-de-fenouil']],
        ['id' => 'carvi', 'label' => 'Carvi', 'synonyms' => ['graines de carvi'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['chou', 'pomme de terre', 'pain', 'porc', 'fromage'],
            'substitutes' => ['graines-de-cumin', 'graines-de-fenouil', 'anis-vert']],
        ['id' => 'paprika', 'label' => 'Paprika', 'synonyms' => ['paprika doux', 'paprika en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['poulet', 'pomme de terre', 'oeuf', 'poivron', 'tomate', 'haricot'],
            'substitutes' => ['paprika-fume', 'piment-espelette', 'piment']],
        ['id' => 'paprika-fume', 'label' => 'Paprika fumé', 'synonyms' => ['pimenton', 'pimenton de la vera'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['pois chiche', 'pomme de terre', 'poulet', 'haricot', 'chou fleur', 'oeuf'],
            'substitutes' => ['paprika', 'piment-espelette', 'piment-de-cayenne']],
        ['id' => 'curcuma', 'label' => 'Curcuma', 'synonyms' => ['curcuma en poudre', 'curcuma moulu'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['riz', 'lentille', 'chou fleur', 'poulet', 'pomme de terre', 'lait de coco'],
            'substitutes' => ['curry', 'safran', 'colombo']],
        ['id' => 'cannelle', 'label' => 'Cannelle moulue', 'synonyms' => ['cannelle', 'cannelle en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['pomme', 'poire', 'carotte', 'agneau', 'riz au lait', 'courge', 'chocolat'],
            'substitutes' => ['cannelle-en-baton', 'quatre-epices', 'muscade']],
        ['id' => 'cannelle-en-baton', 'label' => 'Cannelle en bâton', 'synonyms' => ['baton de cannelle', 'cannelle en batons'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['riz', 'agneau', 'pomme', 'vin chaud', 'compote', 'lait'],
            'substitutes' => ['cannelle', 'badiane', 'clou-de-girofle']],
        ['id' => 'muscade', 'label' => 'Noix de muscade', 'synonyms' => ['muscade', 'muscade moulue', 'muscade en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['epinard', 'pomme de terre', 'bechamel', 'courge', 'chou fleur', 'gratin'],
            'substitutes' => ['quatre-epices', 'cannelle', 'clou-de-girofle']],
        ['id' => 'clou-de-girofle', 'label' => 'Clous de girofle', 'synonyms' => ['clou de girofle', 'girofle'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['oignon', 'boeuf', 'jambon', 'pomme', 'vin chaud', 'bouillon'],
            'substitutes' => ['quatre-epices', 'muscade', 'cannelle']],
        ['id' => 'gingembre', 'label' => 'Gingembre moulu', 'synonyms' => ['gingembre', 'gingembre en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['carotte', 'poulet', 'potiron', 'poire', 'lentille', 'riz'],
            'substitutes' => ['quatre-epices', 'cannelle', 'curcuma'], 'needsDried' => true],
        ['id' => 'ail-en-poudre', 'label' => 'Ail en poudre', 'synonyms' => ['ail semoule', 'ail seche', 'ail deshydrate', 'ail moulu'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['poulet', 'pomme de terre', 'tomate', 'champignon', 'haricot'],
            'substitutes' => ['herbes-de-provence']],
        ['id' => 'cardamome', 'label' => 'Cardamome', 'synonyms' => ['cardamome verte', 'cardamome moulue', 'graines de cardamome'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['riz', 'poulet', 'lentille', 'cafe', 'poire', 'lait'],
            'substitutes' => ['garam-masala', 'cannelle', 'gingembre']],
        ['id' => 'badiane', 'label' => 'Badiane', 'synonyms' => ['anis etoile'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['porc', 'canard', 'boeuf', 'poire', 'bouillon'],
            'substitutes' => ['anis-vert', 'graines-de-fenouil', 'cinq-epices']],
        ['id' => 'anis-vert', 'label' => 'Anis vert', 'synonyms' => ['graines d anis', 'anis'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['poisson', 'carotte', 'biscuit', 'pain'],
            'substitutes' => ['graines-de-fenouil', 'badiane', 'carvi']],
        ['id' => 'graines-de-fenouil', 'label' => 'Graines de fenouil', 'synonyms' => ['fenouil en grains', 'fenouil seche'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['porc', 'poisson', 'tomate', 'saucisse', 'pain'],
            'substitutes' => ['anis-vert', 'carvi', 'graines-de-cumin']],
        ['id' => 'fenugrec', 'label' => 'Fenugrec', 'synonyms' => ['graines de fenugrec', 'fenugrec moulu'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['lentille', 'pomme de terre', 'epinard', 'poulet'],
            'substitutes' => ['curry', 'graines-de-moutarde', 'cumin']],
        ['id' => 'graines-de-coriandre', 'label' => 'Graines de coriandre', 'synonyms' => ['coriandre en grains', 'coriandre moulue', 'coriandre en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['carotte', 'lentille', 'poulet', 'champignon', 'agneau', 'pois chiche'],
            'substitutes' => ['cumin', 'carvi', 'garam-masala']],
        ['id' => 'graines-de-moutarde', 'label' => 'Graines de moutarde', 'synonyms' => ['moutarde en grains'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['lentille', 'chou', 'pomme de terre', 'chou fleur', 'riz'],
            'substitutes' => ['fenugrec', 'graines-de-cumin'], 'allergens' => [Allergen::Mustard]],
        ['id' => 'graines-de-celeri', 'label' => 'Graines de céleri', 'synonyms' => ['celeri en grains'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['tomate', 'chou', 'pomme de terre', 'bouillon'],
            'substitutes' => ['sel-de-celeri', 'graines-de-fenouil'], 'allergens' => [Allergen::Celery]],
        ['id' => 'graines-de-nigelle', 'label' => 'Graines de nigelle', 'synonyms' => ['nigelle', 'cumin noir'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['pain', 'chou fleur', 'pomme de terre', 'carotte'],
            'substitutes' => ['graines-de-cumin', 'graines-de-moutarde']],
        ['id' => 'safran', 'label' => 'Safran', 'synonyms' => ['pistils de safran', 'safran en poudre'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['riz', 'poisson', 'fruits de mer', 'poulet', 'pomme de terre'],
            'substitutes' => ['curcuma', 'paprika']],
        ['id' => 'sumac', 'label' => 'Sumac', 'synonyms' => ['sumac moulu'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['oignon', 'tomate', 'agneau', 'poulet', 'salade'],
            'substitutes' => ['zaatar', 'paprika']],
        ['id' => 'vanille', 'label' => 'Vanille', 'synonyms' => ['gousse de vanille', 'vanille en poudre', 'vanille en gousse'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['lait', 'creme', 'pomme', 'fraise', 'riz au lait'],
            'substitutes' => ['cannelle', 'cardamome']],

        // --- Poivres et piments ----------------------------------------------
        ['id' => 'poivre-noir', 'label' => 'Poivre noir', 'synonyms' => ['poivre', 'poivre moulu', 'poivre en grains', 'poivre noir moulu', 'mignonnette'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['boeuf', 'pomme de terre', 'oeuf', 'fromage', 'champignon', 'pates'],
            'substitutes' => ['poivre-blanc', 'baies-roses', 'piment-espelette']],
        ['id' => 'poivre-blanc', 'label' => 'Poivre blanc', 'synonyms' => ['poivre blanc moulu', 'poivre blanc en grains'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['poisson', 'bechamel', 'pomme de terre', 'oeuf', 'volaille'],
            'substitutes' => ['poivre-noir', 'baies-roses']],
        ['id' => 'baies-roses', 'label' => 'Baies roses', 'synonyms' => ['poivre rose'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['poisson', 'saumon', 'canard', 'fraise', 'agrumes'],
            'substitutes' => ['poivre-noir', 'cinq-baies']],
        ['id' => 'poivre-de-sichuan', 'label' => 'Poivre de Sichuan', 'synonyms' => ['baies de sichuan', 'poivre du sichuan'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['porc', 'tofu', 'aubergine', 'nouilles', 'poulet'],
            'substitutes' => ['cinq-epices', 'poivre-noir']],
        ['id' => 'cinq-baies', 'label' => 'Mélange cinq baies', 'synonyms' => ['5 baies', 'cinq baies', 'poivre 5 baies'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['boeuf', 'canard', 'poisson', 'fromage'],
            'substitutes' => ['poivre-noir', 'baies-roses']],
        ['id' => 'piment-espelette', 'label' => 'Piment d\'Espelette', 'synonyms' => ['espelette'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['oeuf', 'poisson', 'tomate', 'poivron', 'chorizo', 'pomme de terre'],
            'substitutes' => ['paprika', 'paprika-fume', 'piment-de-cayenne']],
        ['id' => 'piment-de-cayenne', 'label' => 'Piment de Cayenne', 'synonyms' => ['cayenne', 'poivre de cayenne'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['haricot', 'poulet', 'tomate', 'chocolat'],
            'substitutes' => ['piment', 'piment-espelette', 'paprika-fume']],
        ['id' => 'piment', 'label' => 'Piment en poudre', 'synonyms' => ['piment', 'piment moulu', 'piment fort', 'piment seche'], 'kind' => self::KIND_SPICE,
            'pairsWith' => ['haricot', 'tomate', 'boeuf', 'poulet', 'riz'],
            'substitutes' => ['piment-de-cayenne', 'piment-espelette', 'paprika'], 'needsDried' => true],

        // --- Herbes séchées --------------------------------------------------
        ['id' => 'thym', 'label' => 'Thym séché', 'synonyms' => ['thym'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['tomate', 'poulet', 'agneau', 'pomme de terre', 'champignon', 'courgette'],
            'substitutes' => ['herbes-de-provence', 'origan', 'romarin', 'sarriette']],
        ['id' => 'romarin', 'label' => 'Romarin séché', 'synonyms' => ['romarin'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['agneau', 'pomme de terre', 'poulet', 'tomate', 'pain'],
            'substitutes' => ['thym', 'herbes-de-provence', 'sarriette']],
        ['id' => 'laurier', 'label' => 'Laurier', 'synonyms' => ['feuille de laurier', 'laurier sauce'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['boeuf', 'lentille', 'pomme de terre', 'bouillon', 'tomate', 'haricot'],
            'substitutes' => ['thym', 'herbes-de-provence']],
        ['id' => 'origan', 'label' => 'Origan séché', 'synonyms' => ['origan'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['tomate', 'pizza', 'courgette', 'aubergine', 'fromage', 'poulet'],
            'substitutes' => ['marjolaine', 'thym', 'herbes-italiennes']],
        ['id' => 'marjolaine', 'label' => 'Marjolaine séchée', 'synonyms' => ['marjolaine'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['tomate', 'champignon', 'pomme de terre', 'veau'],
            'substitutes' => ['origan', 'thym']],
        ['id' => 'sarriette', 'label' => 'Sarriette séchée', 'synonyms' => ['sarriette'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['haricot', 'lentille', 'feve', 'lapin', 'fromage'],
            'substitutes' => ['thym', 'romarin', 'herbes-de-provence']],
        ['id' => 'sauge', 'label' => 'Sauge séchée', 'synonyms' => ['sauge'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['porc', 'veau', 'courge', 'pates', 'haricot'],
            'substitutes' => ['thym', 'romarin', 'marjolaine']],
        ['id' => 'persil', 'label' => 'Persil séché', 'synonyms' => ['persil'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['pomme de terre', 'poisson', 'oeuf', 'tomate', 'ail'],
            'substitutes' => ['ciboulette', 'cerfeuil', 'herbes-de-provence'], 'needsDried' => true],
        ['id' => 'coriandre', 'label' => 'Coriandre séchée', 'synonyms' => ['coriandre', 'feuilles de coriandre'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['poulet', 'riz', 'lentille', 'avocat', 'tomate'],
            'substitutes' => ['persil', 'menthe', 'graines-de-coriandre'], 'needsDried' => true],
        ['id' => 'basilic', 'label' => 'Basilic séché', 'synonyms' => ['basilic'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['tomate', 'pates', 'courgette', 'mozzarella', 'aubergine'],
            'substitutes' => ['origan', 'herbes-italiennes', 'persil'], 'needsDried' => true],
        ['id' => 'ciboulette', 'label' => 'Ciboulette séchée', 'synonyms' => ['ciboulette'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['oeuf', 'pomme de terre', 'fromage blanc', 'saumon'],
            'substitutes' => ['persil', 'aneth'], 'needsDried' => true],
        ['id' => 'menthe', 'label' => 'Menthe séchée', 'synonyms' => ['menthe'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['agneau', 'petits pois', 'concombre', 'boulgour', 'yaourt'],
            'substitutes' => ['coriandre', 'persil', 'basilic'], 'needsDried' => true],
        ['id' => 'aneth', 'label' => 'Aneth séché', 'synonyms' => ['aneth'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['saumon', 'poisson', 'concombre', 'pomme de terre', 'yaourt'],
            'substitutes' => ['graines-de-fenouil', 'persil', 'ciboulette'], 'needsDried' => true],
        ['id' => 'estragon', 'label' => 'Estragon séché', 'synonyms' => ['estragon'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['poulet', 'oeuf', 'poisson', 'champignon'],
            'substitutes' => ['cerfeuil', 'anis-vert', 'persil'], 'needsDried' => true],
        ['id' => 'cerfeuil', 'label' => 'Cerfeuil séché', 'synonyms' => ['cerfeuil'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['oeuf', 'poisson', 'carotte', 'soupe'],
            'substitutes' => ['persil', 'estragon'], 'needsDried' => true],
        ['id' => 'feuilles-de-curry', 'label' => 'Feuilles de curry', 'synonyms' => ['feuille de curry', 'kaloupile'], 'kind' => self::KIND_HERB,
            'pairsWith' => ['lentille', 'riz', 'lait de coco', 'pomme de terre'],
            'substitutes' => ['laurier', 'coriandre']],

        // --- Mélanges --------------------------------------------------------
        ['id' => 'herbes-de-provence', 'label' => 'Herbes de Provence', 'synonyms' => [], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['tomate', 'courgette', 'aubergine', 'poulet', 'agneau', 'pomme de terre'],
            'substitutes' => ['thym', 'origan', 'romarin', 'herbes-italiennes']],
        ['id' => 'herbes-italiennes', 'label' => 'Herbes italiennes', 'synonyms' => ['melange italien'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['tomate', 'pates', 'pizza', 'courgette', 'fromage'],
            'substitutes' => ['herbes-de-provence', 'origan', 'basilic']],
        ['id' => 'curry', 'label' => 'Curry', 'synonyms' => ['curry en poudre', 'poudre de curry', 'curry madras'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['poulet', 'lentille', 'chou fleur', 'riz', 'lait de coco', 'pois chiche'],
            'substitutes' => ['colombo', 'garam-masala', 'curcuma', 'ras-el-hanout'], 'allergens' => [Allergen::Mustard]],
        ['id' => 'colombo', 'label' => 'Colombo', 'synonyms' => ['poudre de colombo', 'epices colombo'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['poulet', 'porc', 'cabri', 'courgette', 'riz'],
            'substitutes' => ['curry', 'garam-masala', 'curcuma'], 'allergens' => [Allergen::Mustard]],
        ['id' => 'garam-masala', 'label' => 'Garam masala', 'synonyms' => [], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['poulet', 'lentille', 'pois chiche', 'agneau', 'epinard'],
            'substitutes' => ['curry', 'ras-el-hanout', 'quatre-epices']],
        ['id' => 'ras-el-hanout', 'label' => 'Ras el hanout', 'synonyms' => [], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['agneau', 'poulet', 'carotte', 'pois chiche', 'semoule', 'courge'],
            'substitutes' => ['garam-masala', 'curry', 'cumin']],
        ['id' => 'quatre-epices', 'label' => 'Quatre-épices', 'synonyms' => ['4 epices'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['porc', 'pate', 'terrine', 'pain', 'boeuf'],
            'substitutes' => ['muscade', 'cannelle', 'clou-de-girofle']],
        ['id' => 'cinq-epices', 'label' => 'Cinq-épices', 'synonyms' => ['5 epices', 'cinq epices chinois'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['porc', 'canard', 'poulet', 'nouilles'],
            'substitutes' => ['badiane', 'poivre-de-sichuan', 'quatre-epices']],
        ['id' => 'tandoori', 'label' => 'Épices tandoori', 'synonyms' => ['tandoori', 'melange tandoori'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['poulet', 'yaourt', 'chou fleur', 'poisson'],
            'substitutes' => ['garam-masala', 'curry', 'paprika']],
        ['id' => 'cajun', 'label' => 'Épices cajun', 'synonyms' => ['cajun', 'melange cajun'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['poulet', 'crevette', 'pomme de terre', 'riz', 'mais'],
            'substitutes' => ['paprika-fume', 'piment-de-cayenne', 'paprika']],
        ['id' => 'zaatar', 'label' => 'Za\'atar', 'synonyms' => ['zaatar', 'zahtar'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['pain', 'yaourt', 'tomate', 'oeuf', 'poulet', 'huile d olive'],
            'substitutes' => ['thym', 'sumac', 'origan'], 'allergens' => [Allergen::Sesame]],
        ['id' => 'dukkah', 'label' => 'Dukkah', 'synonyms' => ['dukka'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['pain', 'oeuf', 'carotte', 'avocat', 'huile d olive'],
            'substitutes' => ['zaatar', 'gomasio'], 'allergens' => [Allergen::Sesame, Allergen::TreeNut]],
        ['id' => 'gomasio', 'label' => 'Gomasio', 'synonyms' => ['gomashio'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['riz', 'legumes', 'salade', 'tofu'],
            'substitutes' => ['zaatar', 'dukkah'], 'allergens' => [Allergen::Sesame]],
        ['id' => 'panch-phoron', 'label' => 'Panch phoron', 'synonyms' => ['panch phoran'], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['lentille', 'pomme de terre', 'aubergine', 'chou fleur'],
            'substitutes' => ['graines-de-cumin', 'graines-de-moutarde', 'fenugrec'], 'allergens' => [Allergen::Mustard]],
        ['id' => 'sel-de-celeri', 'label' => 'Sel de céleri', 'synonyms' => [], 'kind' => self::KIND_BLEND,
            'pairsWith' => ['tomate', 'oeuf', 'bouillon', 'pomme de terre'],
            'substitutes' => ['graines-de-celeri'], 'allergens' => [Allergen::Celery]],
    ];

    /**
     * @return list<array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<Allergen>, needsDried: bool}>
     */
    public function entries(): array
    {
        return array_map(self::complete(...), self::ENTRIES);
    }

    /**
     * @return array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<Allergen>, needsDried: bool}|null
     */
    public function find(string $id): ?array
    {
        foreach (self::ENTRIES as $entry) {
            if ($entry['id'] === $id) {
                return self::complete($entry);
            }
        }

        return null;
    }

    /**
     * @param array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens?: list<Allergen>, needsDried?: bool} $entry
     *
     * @return array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<Allergen>, needsDried: bool}
     */
    private static function complete(array $entry): array
    {
        return $entry + ['allergens' => [], 'needsDried' => false];
    }
}
