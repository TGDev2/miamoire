<?php

declare(strict_types=1);

namespace App\Service\Food;

use App\Entity\HouseholdProductVariant;
use App\Enum\ProductTrait;
use App\Enum\UnitFamily;
use App\Service\TextNormalizer;

/**
 * Dit si un libellé de stock désigne une épice, et laquelle.
 *
 * Reconnaissance à la volée, sans colonne ni passage sur les données (ADR-2) :
 * le stock réel peut contenir du cumin saisi en grammes, en pièces ou en
 * millilitres, et tous doivent être reconnus.
 *
 * Trois règles, parce qu'un nom d'épice se cache dans beaucoup de libellés qui
 * n'en sont pas :
 *
 * - **le terme le plus long gagne**, comme pour {@see FoodTermMatcher} :
 *   « graines de coriandre » n'est pas « coriandre » ;
 * - **le reste du libellé ne doit décrire que l'épice** — sa forme, son état,
 *   son emballage. « Curry de poulet » est un plat, « Moutarde de Dijon » un
 *   condiment, « Pain d'épices » un gâteau : un mot qui n'est pas dans
 *   {@see self::DESCRIPTORS} suffit à écarter le libellé. Mieux vaut une épice
 *   non reconnue, gérée comme un aliment ordinaire, qu'un plat préparé déduit
 *   par pincées ;
 * - **une herbe surtout vendue fraîche n'est une épice que séchée** : « Persil »
 *   est un légume-feuille, « Persil séché » une épice. Le libellé doit le dire,
 *   ou la variante porter le trait {@see ProductTrait::Dried}.
 *
 * Le sel n'en est pas une : aucune entrée du lexique ne le nomme.
 */
final class SpiceRecognizer
{
    /**
     * Les mots qui peuvent accompagner un nom d'épice sans en changer la nature.
     *
     * @var list<string>
     */
    private const DESCRIPTORS = [
        // Liaisons
        'de', 'd', 'du', 'des', 'en', 'a', 'au', 'aux', 'la', 'le', 'l', 'et',
        // Forme
        'moulu', 'moulue', 'moulus', 'moulues', 'poudre', 'grain', 'grains', 'graine', 'graines',
        'entier', 'entiere', 'entiers', 'entieres', 'baton', 'batons', 'feuille', 'feuilles',
        'brin', 'brins', 'gousse', 'gousses', 'pistil', 'pistils', 'semoule',
        // État
        'seche', 'sechee', 'seches', 'sechees', 'sec', 'secs',
        'deshydrate', 'deshydratee', 'deshydrates', 'deshydratees',
        'lyophilise', 'lyophilisee', 'lyophilises', 'lyophilisees',
        'flocon', 'flocons', 'concasse', 'concassee', 'concasses', 'concassees',
        // Qualité
        'bio', 'biologique', 'extra', 'fin', 'fine', 'fins', 'fines', 'pur', 'pure', 'naturel', 'naturelle',
        'premium', 'qualite', 'superieure', 'selection', 'label', 'rouge', 'aop', 'igp',
        'doux', 'douce', 'fort', 'forte', 'fume', 'fumee', 'noir', 'noire', 'blanc', 'blanche',
        'vert', 'verte', 'rose', 'roses',
        // Emballage et quantité
        'pot', 'flacon', 'sachet', 'sachets', 'boite', 'tube', 'recharge', 'moulin', 'bocal',
        'g', 'gr', 'kg', 'ml', 'cl', 'x',
    ];

    /**
     * Ce qui dit qu'une herbe fraîche, un piment ou du gingembre a été séché.
     *
     * @var list<string>
     */
    private const DRIED_MARKERS = [
        'seche', 'sechee', 'seches', 'sechees', 'sec', 'secs',
        'deshydrate', 'deshydratee', 'deshydrates', 'deshydratees',
        'lyophilise', 'lyophilisee', 'lyophilises', 'lyophilisees',
        'moulu', 'moulue', 'moulus', 'moulues', 'poudre', 'flocon', 'flocons',
        'concasse', 'concassee', 'concasses', 'concassees',
    ];

    /** @var array<string, string>|null terme normalisé → id d'entrée */
    private ?array $terms = null;

    /** @var array<string, array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<\App\Enum\Allergen>, needsDried: bool}>|null */
    private ?array $entries = null;

    public function __construct(
        private readonly FoodTermMatcher $matcher,
        private readonly TextNormalizer $normalizer,
        private readonly SpiceLexicon $lexicon,
    ) {
    }

    /**
     * L'entrée du lexique que ce libellé désigne, ou `null` s'il ne désigne pas une épice.
     *
     * @param list<ProductTrait> $traits les traits de la variante, s'ils sont connus
     *
     * @return array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<\App\Enum\Allergen>, needsDried: bool}|null
     */
    public function recognize(string $label, array $traits = []): ?array
    {
        $words = $this->normalizer->toWords($label);
        if ('' === $words) {
            return null;
        }

        $match = $this->matcher->match($words, $this->terms());
        if (null === $match) {
            return null;
        }

        $rest = $this->remainingWords($words, $match['term']);
        foreach ($rest as $word) {
            if (!ctype_digit($word) && !in_array($word, self::DESCRIPTORS, true)) {
                return null;
            }
        }

        $entry = $this->entries()[$match['value']];

        if ($entry['needsDried'] && !$this->saysDried(explode(' ', $words), $traits)) {
            return null;
        }

        return $entry;
    }

    /** La même question, posée sur une variante du foyer. */
    public function recognizeVariant(HouseholdProductVariant $variant): ?array
    {
        return $this->recognize($variant->getName(), $variant->getTraits());
    }

    /**
     * Whether a variant of the stock is managed as a spice: recognized, and
     * not counted in portions (a portion of « curry » is a dish).
     */
    public function isStockSpice(HouseholdProductVariant $variant): bool
    {
        return UnitFamily::Serving !== $variant->getUnitFamily() && null !== $this->recognizeVariant($variant);
    }

    /**
     * Le libellé entier compte : « Persil séché » est aussi le nom de l'entrée.
     *
     * @param list<string>       $words
     * @param list<ProductTrait> $traits
     */
    private function saysDried(array $words, array $traits): bool
    {
        return in_array(ProductTrait::Dried, $traits, true) || [] !== array_intersect($words, self::DRIED_MARKERS);
    }

    /**
     * Les mots du libellé qui ne font pas partie du terme reconnu.
     *
     * @return list<string>
     */
    private function remainingWords(string $words, string $term): array
    {
        // Même tolérance au pluriel que FoodTermMatcher, pour retirer ce qu'il a reconnu.
        $pattern = '/\b'.implode('\s+', array_map(
            static fn (string $word): string => mb_strlen($word) > 3 ? preg_quote($word, '/').'(?:s|x)?' : preg_quote($word, '/'),
            explode(' ', $term),
        )).'\b/';

        $rest = preg_replace($pattern, ' ', $words, 1) ?? $words;

        return array_values(array_filter(explode(' ', $rest), static fn (string $word): bool => '' !== $word));
    }

    /** @return array<string, string> */
    private function terms(): array
    {
        if (null === $this->terms) {
            $this->terms = [];
            foreach ($this->entries() as $id => $entry) {
                foreach ([$entry['label'], ...$entry['synonyms']] as $term) {
                    $this->terms[$this->normalizer->toWords($term)] = $id;
                }
            }
        }

        return $this->terms;
    }

    /** @return array<string, array{id: string, label: string, synonyms: list<string>, kind: string, pairsWith: list<string>, substitutes: list<string>, allergens: list<\App\Enum\Allergen>, needsDried: bool}> */
    private function entries(): array
    {
        if (null === $this->entries) {
            $this->entries = [];
            foreach ($this->lexicon->entries() as $entry) {
                $this->entries[$entry['id']] = $entry;
            }
        }

        return $this->entries;
    }
}
