<?php

declare(strict_types=1);

namespace App\Enum;

/**
 * Les allergènes et régimes reconnus, avec leurs produits dérivés.
 *
 * Écrire « ne propose aucune recette avec des arachides » dans une consigne n'est
 * pas une garantie : un modèle peut l'ignorer, et il suffit qu'il l'ignore une fois.
 * Une exclusion doit donc être **vérifiable** — d'où cette table, qui transforme un
 * mot saisi par l'utilisateur en une liste de termes cherchés dans chaque recette.
 *
 * Un allergène ne se nomme presque jamais par son nom : personne n'écrit
 * « arachide » dans une recette, on y lit « beurre de cacahuète » ou « satay ».
 * C'est cette traduction qui fait tout le travail.
 *
 * Deux pièges symétriques, tous deux couverts par `exceptions()` :
 *
 * - le faux négatif — « cacahuète » non reconnu comme arachide — met quelqu'un
 *   en danger ;
 * - le faux positif — « lait de coco » pris pour du lait, « farine de riz » pour
 *   du gluten — rend l'application inutilisable et pousse à désactiver le contrôle,
 *   ce qui revient au premier cas.
 *
 * Chaque contre-exemple ci-dessous est couvert par un test (leçon n° 2).
 */
enum Allergen: string
{
    case Gluten = 'gluten';
    case Crustacean = 'crustaces';
    case Egg = 'oeufs';
    case Fish = 'poisson';
    case Peanut = 'arachide';
    case Soy = 'soja';
    case Milk = 'lait';
    case TreeNut = 'fruits-a-coque';
    case Celery = 'celeri';
    case Mustard = 'moutarde';
    case Sesame = 'sesame';
    case Sulphite = 'sulfites';
    case Lupin = 'lupin';
    case Mollusc = 'mollusques';
    case Pork = 'porc';
    case Meat = 'viande';
    case Alcohol = 'alcool';

    public function label(): string
    {
        return match ($this) {
            self::Gluten => 'Gluten',
            self::Crustacean => 'Crustacés',
            self::Egg => 'Œufs',
            self::Fish => 'Poisson',
            self::Peanut => 'Arachides',
            self::Soy => 'Soja',
            self::Milk => 'Lait et produits laitiers',
            self::TreeNut => 'Fruits à coque',
            self::Celery => 'Céleri',
            self::Mustard => 'Moutarde',
            self::Sesame => 'Sésame',
            self::Sulphite => 'Sulfites',
            self::Lupin => 'Lupin',
            self::Mollusc => 'Mollusques',
            self::Pork => 'Porc',
            self::Meat => 'Viande (végétarien)',
            self::Alcohol => 'Alcool',
        };
    }

    /**
     * Ce que l'utilisateur peut écrire pour désigner cet allergène.
     *
     * Saisir « cacahuètes » doit activer toute la famille arachide, pas seulement
     * le mot tapé.
     *
     * @return list<string> termes normalisés
     */
    public function aliases(): array
    {
        return match ($this) {
            self::Gluten => ['gluten', 'ble', 'froment'],
            self::Crustacean => ['crustace', 'crustaces', 'fruits de mer', 'fruit de mer'],
            self::Egg => ['oeuf', 'oeufs'],
            self::Fish => ['poisson', 'poissons'],
            self::Peanut => ['arachide', 'arachides', 'cacahuete', 'cacahuetes', 'cacahouete'],
            self::Soy => ['soja', 'soya'],
            self::Milk => ['lait', 'lactose', 'laitier', 'laitiers', 'laitage', 'produits laitiers', 'produit laitier'],
            self::TreeNut => ['fruits a coque', 'fruit a coque', 'noix', 'oleagineux'],
            self::Celery => ['celeri'],
            self::Mustard => ['moutarde'],
            self::Sesame => ['sesame'],
            self::Sulphite => ['sulfite', 'sulfites', 'anhydride sulfureux'],
            self::Lupin => ['lupin'],
            self::Mollusc => ['mollusque', 'mollusques', 'fruits de mer', 'fruit de mer'],
            self::Pork => ['porc', 'cochon'],
            self::Meat => ['viande', 'vegetarien', 'vegetarienne'],
            self::Alcohol => ['alcool'],
        };
    }

    /**
     * Aliases that name only a member or a component of the family.
     *
     * « sans lactose » says nothing of milk proteins, « sans blé » nothing of the
     * other gluten cereals, « sans noix » nothing of hazelnuts: such a « sans »
     * does not excuse the word before it, unless the household typed that alias
     * in its own exclusion.
     *
     * @return list<string> normalised terms, each one also listed in `aliases()`
     */
    public function componentAliases(): array
    {
        return match ($this) {
            self::Milk => ['lactose'],
            self::Gluten => ['ble', 'froment'],
            self::TreeNut => ['noix'],
            default => [],
        };
    }

    /**
     * The names of the whole family, searched in a recipe like its terms.
     *
     * « vegetarien » is an alias of the meat family, but it names a diet, not a
     * food: a « gratin végétarien » holds no meat.
     *
     * @return list<string> normalised terms
     */
    public function familyNames(): array
    {
        return array_values(array_diff(
            $this->aliases(),
            $this->componentAliases(),
            ['vegetarien', 'vegetarienne'],
        ));
    }

    /**
     * Termes cherchés dans les recettes, tolérants au pluriel.
     *
     * @return list<string>
     */
    public function terms(): array
    {
        return match ($this) {
            self::Gluten => [
                'gluten', 'ble', 'froment', 'seigle', 'orge', 'epeautre', 'kamut',
                'farine', 'semoule', 'boulgour', 'couscous', 'pain', 'chapelure',
                'panure', 'biscotte', 'brioche', 'croissant', 'malt', 'seitan',
                'vermicelle', 'ravioli', 'lasagne', 'tagliatelle', 'spaghetti', 'macaroni',
                'penne', 'fusilli', 'coquillette', 'nouille', 'gnocchi', 'pizza', 'crepe',
                'farfalle', 'rigatoni', 'linguine', 'tortellini', 'cannelloni', 'fettuccine',
                'ramen', 'udon', 'baguette', 'blini', 'pita', 'naan', 'focaccia', 'crouton',
                'biscuit',
            ],
            self::Crustacean => [
                'crustace', 'crevette', 'gamba', 'langoustine', 'langouste', 'homard',
                'crabe', 'tourteau', 'ecrevisse', 'araignee de mer', 'scampi',
            ],
            self::Egg => ['oeuf', 'meringue', 'mayonnaise', 'omelette', 'blanc en neige', 'jaune d oeuf'],
            self::Fish => [
                'poisson', 'saumon', 'thon', 'cabillaud', 'colin', 'merlu', 'lieu',
                'sardine', 'anchois', 'truite', 'maquereau', 'hareng', 'dorade',
                'sole', 'bar', 'surimi', 'nuoc mam', 'anguille', 'espadon', 'raie',
                'eglefin', 'merlan', 'lotte', 'morue', 'fletan', 'limande', 'turbot',
                'rouget', 'haddock', 'tilapia',
            ],
            self::Peanut => [
                'arachide', 'cacahuete', 'cacahouete', 'satay', 'sate',
            ],
            self::Soy => ['soja', 'soya', 'tofu', 'tempeh', 'miso', 'edamame', 'tamari'],
            self::Milk => [
                'lait', 'beurre', 'creme', 'fromage', 'yaourt', 'lactose', 'caseine',
                'petit lait', 'lactoserum', 'ghee', 'chantilly', 'bechamel',
                'mozzarella', 'parmesan', 'gruyere', 'emmental', 'comte', 'ricotta',
                'mascarpone', 'feta', 'raclette', 'roquefort', 'camembert', 'cheddar',
                'brie', 'reblochon', 'gouda', 'burrata', 'munster', 'chevre', 'mimolette',
                'cantal', 'tomme', 'gorgonzola', 'pecorino', 'halloumi', 'skyr', 'kefir',
                'babeurre', 'petit suisse', 'faisselle', 'maroilles', 'morbier', 'beaufort',
                'provolone', 'scamorza', 'saint nectaire', 'edam',
            ],
            self::TreeNut => [
                'noix', 'noisette', 'amande', 'pistache', 'cajou', 'pecan',
                'macadamia', 'praline', 'nougat', 'frangipane', 'noix du bresil',
                // Le dukkah égyptien se fait le plus souvent aux noisettes.
                'dukkah', 'dukka',
            ],
            self::Celery => ['celeri'],
            // Les mélanges d'épices qui contiennent le plus souvent ces graines
            // (voir aussi les `allergens` de SpiceLexicon).
            self::Mustard => ['moutarde', 'curry', 'colombo', 'panch phoron', 'panch phoran'],
            self::Sesame => [
                'sesame', 'tahin', 'tahini', 'gomasio', 'gomashio', 'zaatar', 'za atar', 'zahtar', 'dukkah', 'dukka',
                // Hummus is made with tahini.
                'houmous', 'hoummous', 'hummus',
            ],
            self::Sulphite => ['sulfite', 'anhydride sulfureux', 'e220', 'e221', 'e222', 'e223', 'e224'],
            self::Lupin => ['lupin'],
            self::Mollusc => [
                'huitre', 'calamar', 'calmar', 'encornet', 'poulpe', 'seiche',
                'escargot', 'saint jacques', 'bulot', 'palourde', 'coque', 'bigorneau',
                'petoncle', 'chipiron',
            ],
            self::Pork => [
                'porc', 'jambon', 'lardon', 'bacon', 'saucisson', 'chorizo', 'boudin',
                'andouille', 'rillette', 'saindoux', 'couenne', 'pancetta', 'coppa',
                'petit sale', 'poitrine fumee', 'salami', 'mortadelle', 'prosciutto',
            ],
            self::Meat => [
                'viande', 'boeuf', 'veau', 'agneau', 'mouton', 'porc', 'poulet',
                'dinde', 'canard', 'lapin', 'gibier', 'steak', 'escalope', 'gelatine',
                'lardon', 'jambon', 'saucisse', 'merguez', 'bacon', 'volaille',
                'bouillon de volaille', 'bouillon de boeuf', 'chair a saucisse',
                'salami', 'mortadelle', 'prosciutto',
            ],
            self::Alcohol => [
                'vin', 'biere', 'rhum', 'whisky', 'vodka', 'cognac', 'liqueur',
                'kirsch', 'calvados', 'armagnac', 'porto', 'champagne', 'cidre',
            ],
        };
    }

    /**
     * Termes cherchés au mot exact, sans tolérance de pluriel.
     *
     * « moule » est le piège du genre : au singulier c'est un ustensile de
     * pâtisserie, au pluriel un mollusque. Tolérer le pluriel sur « moule »
     * écarterait la moitié des recettes de gâteau.
     *
     * @return list<string>
     */
    public function strictTerms(): array
    {
        return match ($this) {
            self::Mollusc => ['moules'],
            self::Gluten => ['pates', 'pate brisee', 'pate feuilletee', 'pate a pizza'],
            default => [],
        };
    }

    /**
     * Expressions qui CONTIENNENT un terme sans être l'allergène.
     *
     * Elles sont retirées du texte avant toute recherche : « lait de coco » disparaît,
     * et le mot « lait » qu'il contenait avec lui.
     *
     * @return list<string>
     */
    public function exceptions(): array
    {
        return match ($this) {
            self::Gluten => [
                'farine de riz', 'farine de mais', 'farine de sarrasin', 'farine de chataigne',
                'farine de pois chiche', 'farine de coco', 'farine d amande', 'farine de manioc',
                'pates de riz', 'pain de mais', 'semoule de mais',
                'nouille de riz', 'nouille de konjac',
            ],
            self::Milk => [
                // Un « lait » végétal n'est pas du lait, et c'est le contre-exemple
                // le plus courant dans une recette adaptée.
                'lait de coco', 'lait de soja', 'lait d amande', 'lait de riz',
                'lait d avoine', 'lait de noisette', 'lait vegetal', 'lait de cajou',
                'creme de coco', 'creme de soja', 'creme vegetale', 'creme d amande',
                'beurre de cacahuete', 'beurre d arachide', 'beurre de karite',
                'beurre d amande', 'beurre de coco', 'beurre vegetal', 'beurre de noisette',
                'fromage vegetal', 'yaourt de soja', 'yaourt vegetal',
                // Water kefir is fermented sugared water, not milk.
                'kefir de fruit',
                // « produit non laitier » denies the family without a « sans ».
                'non laitier',
            ],
            self::TreeNut => [
                // La noix de coco n'est pas un fruit à coque au sens réglementaire,
                // et la noix de muscade est une épice.
                'noix de coco', 'noix de muscade', 'lait de coco', 'creme de coco',
                'huile de coco', 'farine de coco',
            ],
            self::Alcohol => [
                'vinaigre de vin', 'vinaigre de vin blanc', 'vinaigre de vin rouge', 'vinaigre d alcool',
                'biere sans alcool', 'vin sans alcool',
            ],
            self::Pork => [
                'jambon de dinde', 'jambon de volaille', 'bacon de dinde',
                'salami de dinde', 'salami de volaille', 'mortadelle de dinde', 'mortadelle de volaille',
            ],
            self::Meat => [
                'steak de soja', 'steak vegetal', 'viande vegetale', 'viande hachee vegetale',
                'bouillon de legumes', 'saucisse vegetale', 'lardon vegetal', 'gelatine vegetale',
            ],
            self::Mollusc => [
                'moules a gateau', 'moules a tarte',
                // A soft-boiled egg, a nut, a macaron shell: no mollusc in any of them.
                'a la coque', 'fruit a coque', 'coque de macaron',
            ],
            // Curry leaves (kaloupilé) are a herb: no mustard in them.
            self::Mustard => ['feuilles de curry', 'feuille de curry'],
            // « au lieu de » means "instead of", not the fish called lieu.
            self::Fish => ['sans poisson', 'au lieu de', 'au lieu d'],
            default => [],
        };
    }

    /**
     * La sévérité par défaut quand cet allergène est ajouté aux exclusions.
     *
     * Les 14 familles réglementées engagent la responsabilité alimentaire au
     * sens strict. `Meat` et `Pork` relèvent d'un régime (végétarien, religieux),
     * pas d'un risque physiologique ; `Alcohol` n'est le plus souvent qu'une
     * préférence. L'utilisateur reste libre de corriger ce défaut ensuite.
     */
    public function defaultSeverity(): ExclusionSeverity
    {
        return match ($this) {
            self::Meat, self::Pork => ExclusionSeverity::Diet,
            self::Alcohol => ExclusionSeverity::Preference,
            default => ExclusionSeverity::Allergy,
        };
    }

    /**
     * L'identifiant de la taxonomie Open Food Facts qui correspond à cet allergène.
     *
     * Sert à confronter une exclusion déclarée aux `allergens_tags`/`traces_tags`
     * qu'Open Food Facts attache à une fiche produit — un contrôle structuré,
     * distinct du grep sur le texte de la recette fait par `DietaryGuard`.
     *
     * `Meat`, `Pork` et `Alcohol` n'ont pas d'équivalent dans cette taxonomie
     * (ce ne sont pas des allergènes au sens d'OFF) : liste vide, le contrôle
     * structuré ne s'applique pas et seul le contrôle lexical protège.
     *
     * @return list<string>
     */
    public function offTags(): array
    {
        return match ($this) {
            self::Gluten => ['en:gluten'],
            self::Crustacean => ['en:crustaceans'],
            self::Egg => ['en:eggs'],
            self::Fish => ['en:fish'],
            self::Peanut => ['en:peanuts'],
            self::Soy => ['en:soybeans'],
            self::Milk => ['en:milk'],
            self::TreeNut => ['en:nuts'],
            self::Celery => ['en:celery'],
            self::Mustard => ['en:mustard'],
            self::Sesame => ['en:sesame-seeds'],
            self::Sulphite => ['en:sulphur-dioxide-and-sulphites'],
            self::Lupin => ['en:lupin'],
            self::Mollusc => ['en:molluscs'],
            self::Pork, self::Meat, self::Alcohol => [],
        };
    }

    /**
     * Every family named by one element of a typed exclusion.
     *
     * A family counts only if its name remains once its own exceptions are
     * removed: « lait de soja » names soy, not milk. A precise name does not
     * widen the exclusion either: « viande de porc » names pork, not all meat.
     *
     * When nothing remains, the first family found is kept: « noix de coco »
     * has always excluded tree nuts, and an exclusion in place never loosens.
     *
     * @param string $food normalised text
     *
     * @return list<self>
     */
    public static function namedIn(string $food): array
    {
        $found = array_values(array_filter(
            self::cases(),
            static fn (self $family): bool => $family->isNamedIn($food),
        ));

        $named = array_values(array_filter(
            $found,
            static fn (self $family): bool => $family->isNamedIn($family->withoutExceptions($food)),
        ));

        if (in_array(self::Pork, $named, true)) {
            $named = array_values(array_filter($named, static fn (self $family): bool => self::Meat !== $family));
        }

        return [] !== $named ? $named : array_slice($found, 0, 1);
    }

    private function isNamedIn(string $food): bool
    {
        foreach ($this->aliases() as $alias) {
            if (1 === preg_match('/\b'.preg_quote($alias, '/').'\b/', $food)) {
                return true;
            }
        }

        return false;
    }

    private function withoutExceptions(string $food): string
    {
        foreach ($this->exceptions() as $phrase) {
            $food = preg_replace('/\b'.preg_quote($phrase, '/').'\b/', ' ', $food) ?? $food;
        }

        return $food;
    }
}
