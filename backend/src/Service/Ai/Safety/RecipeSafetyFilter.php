<?php

declare(strict_types=1);

namespace App\Service\Ai\Safety;

/**
 * Écarte les recettes qui ne respectent pas les exclusions du foyer.
 *
 * Le modèle reçoit déjà la consigne ; ce filtre ne lui fait pas confiance. Une
 * recette qui touche un aliment exclu est **retirée**, pas annotée : signaler
 * « attention, contient des arachides » sur une proposition qu'on affiche quand
 * même laisse la responsabilité à celui qui lit. Une allergie ne se délègue pas.
 *
 * Tout ce qui nomme un aliment est inspecté — pas seulement la liste des
 * ingrédients. Une recette peut être conforme dans ses ingrédients et
 * introduire l'allergène à l'étape 4 (« servir avec du pain grillé »), ou par
 * une substitution proposée en passant.
 */
class RecipeSafetyFilter
{
    /**
     * @param list<array<string, mixed>> $recipes
     * @param array<string, string>      $inventoryLabels clé de variante → libellé culinaire
     *
     * @return array{recipes: list<array<string, mixed>>, rejected: list<array{recipeName: string, reason: string}>}
     */
    public function apply(array $recipes, DietaryGuard $guard, array $inventoryLabels = []): array
    {
        if ($guard->isEmpty()) {
            return ['recipes' => array_values($recipes), 'rejected' => []];
        }

        $kept = [];
        $rejected = [];

        foreach ($recipes as $recipe) {
            $violation = $guard->inspectFields($this->inspectableFields($recipe, $inventoryLabels));

            if (null === $violation) {
                $kept[] = $recipe;
                continue;
            }

            $rejected[] = [
                'recipeName' => is_string($recipe['recipeName'] ?? null) ? $recipe['recipeName'] : 'Proposition sans nom',
                'reason' => $violation->describe(),
            ];
        }

        return ['recipes' => $kept, 'rejected' => $rejected];
    }

    /**
     * Les champs d'une recette où un aliment exclu peut se cacher.
     *
     * Rendue publique pour `RecipePlanService`, qui rejoue exactement le même
     * contrôle lexical au moment d'ouvrir ou de confirmer une recette — la
     * première ligne de défense ne doit pas diverger entre génération et
     * réévaluation.
     *
     * @param array<string, mixed>  $recipe
     * @param array<string, string> $inventoryLabels
     *
     * @return array<string, string|list<string|list<string>>>
     */
    public function inspectableFields(array $recipe, array $inventoryLabels): array
    {
        return [
            'le titre' => is_string($recipe['recipeName'] ?? null) ? $recipe['recipeName'] : '',
            'le résumé' => is_string($recipe['summary'] ?? null) ? $recipe['summary'] : '',
            'les ingrédients' => $this->keyedLabels($recipe['ingredientsFromInventory'] ?? null, $inventoryLabels),
            'les ingrédients à acheter' => $this->labels($recipe['missingIngredients'] ?? null),
            'les adaptations' => $this->substitutions($recipe['substitutions'] ?? null),
            'l\'étape' => $this->steps($recipe['steps'] ?? null),
            'l\'épice' => $this->spices($recipe['spices'] ?? null, $inventoryLabels),
            'la déduction de stock' => $this->keyedLabels($recipe['stockConsumptionProposal'] ?? null, $inventoryLabels),
        ];
    }

    /** @return list<string> */
    private function labels(mixed $entries): array
    {
        if (!is_array($entries)) {
            return [];
        }

        $labels = [];
        foreach ($entries as $entry) {
            if (is_array($entry) && is_string($entry['label'] ?? null)) {
                $labels[] = $entry['label'];
            }
        }

        return $labels;
    }

    /** @return list<string> */
    private function substitutions(mixed $entries): array
    {
        if (!is_array($entries)) {
            return [];
        }

        $texts = [];
        foreach ($entries as $entry) {
            if (!is_array($entry)) {
                continue;
            }

            foreach (['original', 'replacedBy', 'reason'] as $field) {
                if (is_string($entry[$field] ?? null)) {
                    $texts[] = $entry[$field];
                }
            }
        }

        return $texts;
    }

    /**
     * A step is a text, or an object carrying its text (the model's v2 format):
     * both are read, or an excluded food would slip through a step object.
     *
     * @return list<string>
     */
    private function steps(mixed $steps): array
    {
        if (!is_array($steps)) {
            return [];
        }

        $texts = [];
        foreach ($steps as $step) {
            $text = is_array($step) ? ($step['text'] ?? null) : $step;

            if (is_string($text)) {
                $texts[] = $text;
            }
        }

        return $texts;
    }

    /**
     * A spice can name an excluded food in its label (a blend) or in how it is
     * used ("parsemer de cacahuètes"). Its key designates the pot that is
     * deducted, so the pot's real label is judged too, as in `keyedLabels()`.
     *
     * @param array<string, string> $inventoryLabels
     *
     * @return list<list<string>> one list of texts per spice
     */
    private function spices(mixed $entries, array $inventoryLabels): array
    {
        if (!is_array($entries)) {
            return [];
        }

        $spices = [];
        foreach ($entries as $entry) {
            if (!is_array($entry)) {
                continue;
            }

            $texts = [];
            foreach (['label', 'how'] as $field) {
                if (is_string($entry[$field] ?? null)) {
                    $texts[] = $entry[$field];
                }
            }

            $key = is_string($entry['key'] ?? null) ? trim($entry['key']) : '';
            if (isset($inventoryLabels[$key])) {
                $texts[] = $inventoryLabels[$key];
            }

            $spices[] = $texts;
        }

        return $spices;
    }

    /**
     * A line that carries a key is judged on the inventory's real label too, not
     * only on the one the recipe wrote: the key is what designates the food that
     * is used and deducted. An imported recipe can call the stock's peanut
     * butter "Pâte à tartiner".
     *
     * @param array<string, string> $inventoryLabels
     *
     * @return list<list<string>> one list of texts per line
     */
    private function keyedLabels(mixed $entries, array $inventoryLabels): array
    {
        if (!is_array($entries)) {
            return [];
        }

        $lines = [];
        foreach ($entries as $entry) {
            if (!is_array($entry)) {
                continue;
            }

            $texts = [];

            if (is_string($entry['label'] ?? null)) {
                $texts[] = $entry['label'];
            }

            $key = is_string($entry['key'] ?? null) ? $entry['key'] : null;
            if (null !== $key && isset($inventoryLabels[$key])) {
                $texts[] = $inventoryLabels[$key];
            }

            $lines[] = $texts;
        }

        return $lines;
    }
}
