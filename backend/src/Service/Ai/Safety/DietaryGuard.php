<?php

declare(strict_types=1);

namespace App\Service\Ai\Safety;

use App\Enum\Allergen;
use App\Service\TextNormalizer;

/**
 * Le contrôle qui rend une exclusion alimentaire opposable.
 *
 * Jusqu'ici, « ne propose aucune recette avec des arachides » n'était qu'une phrase
 * dans la consigne envoyée au modèle. Rien ne le forçait à la respecter, et rien
 * ne permettait de vérifier qu'il l'avait fait. Une allergie ne se demande pas
 * poliment : elle se vérifie.
 *
 * Le garde travaille en deux temps, et l'ordre compte :
 *
 * 1. il **efface** du texte les expressions qui contiennent un terme sans être
 *    l'allergène — « lait de coco », « farine de riz », « beurre de cacahuète »
 *    quand c'est le lait qu'on évite ;
 * 2. il **cherche** ensuite les termes restants, sur frontière de mot, pour que
 *    « vin » ne se déclenche pas sur « vinaigre » ni « ble » sur « ensemble ».
 *
 * Sans la première étape le contrôle serait inutilisable ; sans la seconde il
 * serait inutile.
 */
final class DietaryGuard
{
    /** @var list<array{exclusion: string, patterns: list<string>, exceptions: list<string>}> */
    private array $rules;

    /** @param list<string> $exclusions texte libre saisi par le foyer */
    public function __construct(
        private readonly TextNormalizer $normalizer,
        array $exclusions,
    ) {
        $this->rules = $this->compile($exclusions);
    }

    public function isEmpty(): bool
    {
        return [] === $this->rules;
    }

    /**
     * The labels of the active exclusions, each one once: two rules may share a
     * label (« lait » and « lactose »), and this list goes into the model's prompt.
     *
     * @return list<string>
     */
    public function exclusions(): array
    {
        return array_values(array_unique(array_column($this->rules, 'exclusion')));
    }

    /** Le premier manquement trouvé dans ce texte, ou `null` s'il est conforme. */
    public function inspect(string $text, string $location): ?DietaryViolation
    {
        if ([] === $this->rules || '' === trim($text)) {
            return null;
        }

        $haystack = $this->pad($this->normalizer->toWords($text));

        foreach ($this->rules as $rule) {
            $cleaned = $haystack;

            // L'ordre est essentiel : on retire d'abord les faux positifs connus.
            foreach ($rule['exceptions'] as $exception) {
                $cleaned = preg_replace($exception, ' ', $cleaned) ?? $cleaned;
            }

            foreach ($rule['patterns'] as $pattern) {
                if (1 === preg_match($pattern, $cleaned, $found)) {
                    return new DietaryViolation($rule['exclusion'], trim($found[0]), $location);
                }
            }
        }

        return null;
    }

    /**
     * A list field is numbered by line, as the user reads it. A line may carry
     * several texts — what the recipe wrote and the stock's real label — each
     * judged on its own, so that one text's exception (« sans gluten ») never
     * excuses another's match.
     *
     * @param array<string, string|list<string|list<string>>> $fields texte indexé par emplacement lisible
     */
    public function inspectFields(array $fields): ?DietaryViolation
    {
        foreach ($fields as $location => $value) {
            foreach (is_array($value) ? $value : [$value] as $index => $line) {
                $where = is_array($value) ? sprintf('%s %d', $location, $index + 1) : $location;

                foreach (is_array($line) ? $line : [$line] as $text) {
                    if (!is_string($text)) {
                        continue;
                    }

                    $violation = $this->inspect($text, $where);

                    if (null !== $violation) {
                        return $violation;
                    }
                }
            }
        }

        return null;
    }

    /**
     * One rule per family an element names, plus one on the very food typed when
     * the element says more than the name of a family: « noix de coco » excludes
     * tree nuts, whose exceptions would otherwise let the coconut through.
     *
     * @param list<string> $exclusions
     *
     * @return list<array{exclusion: string, patterns: list<string>, exceptions: list<string>}>
     */
    private function compile(array $exclusions): array
    {
        $rules = [];
        $seen = [];

        foreach ($exclusions as $raw) {
            foreach (ExclusionText::parse($raw, $this->normalizer) as $element) {
                if (isset($seen[$element->food])) {
                    continue;
                }
                $seen[$element->food] = true;

                foreach ($element->families as $family) {
                    $rules[] = $this->allergenRule($family, $element->food);
                }

                if (!$element->isFamilyName($this->normalizer)) {
                    $rules[] = $this->freeTextRule($element->label, $element->food);
                }
            }
        }

        return $rules;
    }

    /**
     * The exceptions run in this order, and the order matters:
     *
     * 1. the known phrases of `Allergen::exceptions()` (« lait de coco ») ;
     * 2. a negation of the whole family, which takes the word before it along
     *    (« pain sans gluten ») ;
     * 3. a negated mention of a single term, which takes nothing else
     *    (« fromage sans lactose » keeps « fromage »).
     *
     * Were 3 to run before 2, « pain sans gluten » would lose « sans gluten »
     * and keep « pain ».
     *
     * @param string $exclusion the element of the household's exclusion, normalised
     *
     * @return array{exclusion: string, patterns: list<string>, exceptions: list<string>}
     */
    private function allergenRule(Allergen $allergen, string $exclusion): array
    {
        $terms = array_merge($allergen->terms(), $allergen->strictTerms());

        $patterns = array_merge(
            array_map(fn (string $term) => $this->tolerantPattern($term), $allergen->terms()),
            array_map(fn (string $term) => $this->strictPattern($term), $allergen->strictTerms()),
            array_map(fn (string $name) => $this->tolerantPattern($name), $allergen->familyNames()),
        );

        return [
            'exclusion' => $allergen->label(),
            'patterns' => $patterns,
            'exceptions' => array_merge(
                array_map(fn (string $phrase) => $this->tolerantPattern($phrase), $allergen->exceptions()),
                array_map(fn (string $name) => $this->freeFromPattern($name), $this->freeFromNames($allergen, $exclusion)),
                array_map(fn (string $term) => $this->negatedMentionPattern($term), $terms),
            ),
        ];
    }

    /**
     * The names whose « sans » excuses the word before it: the aliases minus those
     * naming only a component, plus any alias the household wrote itself — whoever typed
     * « lactose » accepts a « lait sans lactose ».
     *
     * @return list<string>
     */
    private function freeFromNames(Allergen $allergen, string $exclusion): array
    {
        $written = array_filter(
            $allergen->aliases(),
            static fn (string $alias): bool => 1 === preg_match('/\b'.preg_quote($alias, '/').'\b/', $exclusion),
        );

        return array_values(array_unique(array_merge(
            array_diff($allergen->aliases(), $allergen->componentAliases()),
            $written,
        )));
    }

    /**
     * Une exclusion que le catalogue ne connaît pas — « brocoli », « coriandre ».
     *
     * Aucun dérivé n'est deviné : on ne cherche que ce qui a été écrit. Inventer
     * des synonymes pour un terme inconnu produirait des rejets incompréhensibles.
     *
     * The pattern and its « sans X » start from the same singular, so that
     * « fraises » finds « coulis de fraise » and accepts « tarte sans fraise ».
     *
     * @return array{exclusion: string, patterns: list<string>, exceptions: list<string>}
     */
    private function freeTextRule(string $label, string $food): array
    {
        $singular = $this->singular($food);

        return [
            'exclusion' => $label,
            'patterns' => [$this->tolerantPattern($singular)],
            'exceptions' => [$this->freeFromPattern($singular)],
        ];
    }

    /**
     * Drops the final « s » or « x » of each word of more than four letters:
     * `tolerantBody()` then accepts both numbers. A strict term keeps its form,
     * « moules » is a mollusc and « moule » a cake tin.
     */
    private function singular(string $food): string
    {
        $strictTerms = array_merge(...array_map(
            static fn (Allergen $family): array => $family->strictTerms(),
            Allergen::cases(),
        ));

        return implode(' ', array_map(
            static fn (string $word): string => mb_strlen($word) > 4 && !in_array($word, $strictTerms, true)
                ? preg_replace('/[sx]$/', '', $word) ?? $word
                : $word,
            explode(' ', $food),
        ));
    }

    /**
     * « sans gluten » et l'aliment qu'il qualifie.
     *
     * Retirer la seule mention « sans gluten » ne suffit pas : « pain sans gluten »
     * laisserait le mot « pain », qui est justement un terme du gluten. On absorbe
     * donc le mot qui précède — un seul, délibérément, pour que
     * « pain sans gluten puis de la farine de blé » continue de se faire écarter
     * sur la farine.
     *
     * Only a name of the whole family (or a free-text exclusion) earns this: a
     * « lait sans lactose » is still milk, a « jambon sans couenne » still pork.
     */
    private function freeFromPattern(string $name): string
    {
        return '/\b(?:[a-z0-9]+\s+)?sans\s+'.$this->tolerantBody($name).'\b/';
    }

    /** « brownie sans beurre » cites no butter: only « sans beurre » goes. */
    private function negatedMentionPattern(string $term): string
    {
        return '/\bsans\s+'.$this->tolerantBody($term).'\b/';
    }

    /** Tolère le pluriel : « cacahuete » reconnaît « cacahuetes ». */
    private function tolerantPattern(string $term): string
    {
        return '/\b'.$this->tolerantBody($term).'\b/';
    }

    private function tolerantBody(string $term): string
    {
        $words = array_map(
            static fn (string $word): string => mb_strlen($word) > 3
                ? preg_quote($word, '/').'(?:s|x)?'
                : preg_quote($word, '/'),
            array_filter(explode(' ', $term), static fn (string $word) => '' !== $word),
        );

        return implode('\s+', $words);
    }

    private function strictPattern(string $term): string
    {
        return '/\b'.preg_quote($term, '/').'\b/';
    }

    /** Des espaces aux extrémités : `\b` reste vrai en début et en fin de texte. */
    private function pad(string $value): string
    {
        return ' '.$value.' ';
    }
}
