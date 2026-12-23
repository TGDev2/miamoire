<?php

declare(strict_types=1);

namespace App\Http;

use App\Entity\Household;
use App\Enum\Equipment;
use App\Enum\FoodGroup;
use App\Enum\MealTemperature;
use App\Service\Ai\PriorityChoice;
use App\Service\Ai\RecipeRequest;

/** Reads what a household asks of the recipe generator. */
final class RecipeRequestReader
{
    /** Le corps commun à `suggest`, `prompt` et `/api/dinner` : une seule lecture, pour qu'aucun ne dérive. */
    public function read(JsonPayload $payload, Household $household): RecipeRequest
    {
        // Les exclusions du foyer s'appliquent par défaut, la requête peut les compléter.
        $exclusions = array_values(array_unique(array_merge(
            $household->getDietaryExclusionLabels(),
            $payload->stringList('exclusions'),
        )));

        return new RecipeRequest(
            people: max(1, min(20, $payload->int('people', 2) ?? 2)),
            mealType: $payload->string('mealType'),
            mealTemperature: $payload->enum('mealTemperature', MealTemperature::class),
            maxMinutes: $payload->int('maxMinutes'),
            // Réduits aux équipements connus : une chaîne inconnue était jusqu'ici
            // recopiée telle quelle dans le prompt, autorisant le modèle à se
            // servir d'un appareil qui n'existe pas.
            equipment: Equipment::fromValues($payload->stringList('equipment')),
            exclusions: $exclusions,
            allowExtraIngredients: $payload->bool('allowExtraIngredients'),
            // Facultatif : demander des recettes sans rien imposer reste le cas
            // courant. Au plus 3 — le premier est une contrainte, les autres
            // de simples préférences (voir RecipeRequest).
            priorities: array_slice(PriorityChoice::listFrom($payload), 0, 3),
            // Absent dans les applications antérieures : aucune contrainte de
            // composition, comme avant.
            foodGroups: FoodGroup::fromValues($payload->stringList('foodGroups')),
        );
    }
}
