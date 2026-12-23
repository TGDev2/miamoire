<?php

declare(strict_types=1);

namespace App\Service\Ai\Safety;

use App\Enum\Allergen;
use App\Service\TextNormalizer;

/**
 * One food named in a typed exclusion.
 *
 * « allergie aux fraises et aux kiwis » names two of them. The lexical check
 * (`DietaryGuard`) and the check of the product sheets (`RecipePlanService`)
 * both read an entry through this class, so that they never disagree on what
 * the household excluded.
 */
final readonly class ExclusionText
{
    /** « et » and « ou » only as whole words: « kiwi et/ou fraise », never « poulet ». */
    private const SEPARATOR = '~[,;/+&]|(?<![^\s,;/+&])(?:et|ou)(?![^\s,;/+&])~iu';

    private const INTRODUCTION = '/^(?:allergies?|allergiques?|intolerances?|intolerante?s?|sans|pas)\b\s*/';

    private const LEADING_ARTICLES = '/^(?:(?:a|au|aux|de|du|des|d|la|le|les|l)\b\s*)+/';

    /**
     * @param string         $label    the element as typed, the one the household reads
     * @param string         $food     normalised, without introduction nor leading article
     * @param list<Allergen> $families every family the element names
     */
    private function __construct(
        public string $label,
        public string $food,
        public array $families,
    ) {
    }

    /** @return list<self> an element that names no food is left out */
    public static function parse(string $entry, TextNormalizer $normalizer): array
    {
        $elements = [];

        // Split before normalising, which erases the punctuation.
        foreach (preg_split(self::SEPARATOR, $entry) ?: [$entry] as $part) {
            $food = $normalizer->toWords($part);
            $food = preg_replace([self::INTRODUCTION, self::LEADING_ARTICLES], '', $food) ?? $food;

            // An empty food would make a pattern that rejects every recipe.
            if ('' !== $food) {
                $elements[] = new self(trim($part), $food, Allergen::namedIn($food));
            }
        }

        return $elements;
    }

    /** Whether the element says nothing more than the name of one of its families. */
    public function isFamilyName(TextNormalizer $normalizer): bool
    {
        foreach ($this->families as $family) {
            if (\in_array($this->food, $family->aliases(), true) || $this->food === $normalizer->toWords($family->label())) {
                return true;
            }
        }

        return false;
    }
}
