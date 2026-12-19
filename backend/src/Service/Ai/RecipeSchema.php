<?php

declare(strict_types=1);

namespace App\Service\Ai;

use App\Enum\FoodCut;
use App\Enum\FoodGroup;

/**
 * Schéma JSON imposé à la réponse du modèle.
 *
 * Les structured outputs garantissent une réponse exploitable sans parsing
 * approximatif — indispensable puisque cette réponse pilote ensuite une
 * proposition de déduction de stock.
 */
final class RecipeSchema
{
    public const FEASIBILITY_READY = 'ready';
    public const FEASIBILITY_ADAPTED = 'adapted';
    public const FEASIBILITY_NEEDS_SHOPPING = 'needs_shopping';

    /** « Je n'ai supposé aucune forme » — parce que l'inventaire la donnait déjà. */
    public const CUT_NONE = 'none';

    /** Whether the cook is busy during a step (`active`) or it happens alone (`passive`). */
    public const ATTENTIONS = ['active', 'passive'];

    /** Single pieces of equipment a step can occupy. */
    public const EQUIPMENTS = ['none', 'oven', 'microwave', 'blender'];

    /** Spice measures: pinch, teaspoon, tablespoon. */
    public const MEASURES = ['pinch', 'teaspoon', 'tablespoon'];

    /** How a spice goes into the dish. */
    public const TECHNIQUES = ['toast_dry', 'bloom_in_fat', 'simmer_in', 'stir_in_off_heat', 'sprinkle_to_serve', 'rub_or_marinate'];

    /** @return array<string, mixed> */
    public static function definition(): array
    {
        return [
            'type' => 'object',
            'additionalProperties' => false,
            'required' => ['recipes'],
            'properties' => [
                'recipes' => [
                    'type' => 'array',
                    'items' => self::recipe(),
                ],
            ],
        ];
    }

    /** @return array<string, mixed> */
    private static function recipe(): array
    {
        return [
            'type' => 'object',
            'additionalProperties' => false,
            'required' => [
                'recipeName', 'feasibility', 'servings', 'preparationTime', 'summary',
                'ingredientsFromInventory', 'missingIngredients', 'substitutions',
                'steps', 'stockConsumptionProposal', 'includesSideDish', 'utensils',
                'foodGroups', 'spices',
            ],
            'properties' => [
                'recipeName' => ['type' => 'string'],
                // Ustensiles et équipements réellement nécessaires à CETTE recette,
                // concrets plutôt que génériques — voir la règle correspondante du
                // prompt système.
                'utensils' => [
                    'type' => 'array',
                    'items' => ['type' => 'string'],
                ],
                // Vrai seulement quand un accompagnement a été ajouté parce que le
                // plat principal ne se suffisait pas à lui seul — voir la règle
                // correspondante du prompt système.
                'includesSideDish' => ['type' => 'boolean'],
                // Les groupes que le plat contient réellement, chacun avec
                // l'ingrédient qui le fournit. Requis même sans demande : c'est
                // sur cette déclaration que `FoodGroupFilter` vérifie une
                // composition imposée.
                'foodGroups' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['group', 'ingredient'],
                        'properties' => [
                            'group' => [
                                'type' => 'string',
                                'enum' => array_map(
                                    static fn (FoodGroup $group): string => $group->value,
                                    FoodGroup::cases(),
                                ),
                            ],
                            'ingredient' => ['type' => 'string'],
                        ],
                    ],
                ],
                'feasibility' => [
                    'type' => 'string',
                    'enum' => [
                        self::FEASIBILITY_READY,
                        self::FEASIBILITY_ADAPTED,
                        self::FEASIBILITY_NEEDS_SHOPPING,
                    ],
                ],
                'servings' => ['type' => 'integer'],
                'preparationTime' => ['type' => 'integer'],
                'summary' => ['type' => 'string'],
                'ingredientsFromInventory' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['key', 'label', 'quantity', 'unit', 'essential', 'assumedCut'],
                        'properties' => [
                            'key' => ['type' => 'string'],
                            'label' => ['type' => 'string'],
                            'quantity' => ['type' => 'number'],
                            'unit' => self::unitEnum(),
                            'essential' => ['type' => 'boolean'],
                            // La forme que la recette a supposée quand l'inventaire ne
                            // la donnait pas — voir la règle correspondante du prompt.
                            // C'est ce qui transforme la fiche recette en moment
                            // d'apprentissage : l'utilisateur voit la supposition à
                            // l'endroit exact où il peut la démentir.
                            'assumedCut' => self::cutEnum(),
                        ],
                    ],
                ],
                'missingIngredients' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['label', 'quantity', 'unit', 'essential'],
                        'properties' => [
                            'label' => ['type' => 'string'],
                            'quantity' => ['type' => 'number'],
                            'unit' => self::unitEnum(),
                            'essential' => ['type' => 'boolean'],
                        ],
                    ],
                ],
                'substitutions' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['original', 'replacedBy', 'reason'],
                        'properties' => [
                            'original' => ['type' => 'string'],
                            'replacedBy' => ['type' => 'string'],
                            'reason' => ['type' => 'string'],
                        ],
                    ],
                ],
                // Each step is written once, with what the code needs to plan
                // the cooking: the API serves the texts as `steps` and the rest
                // as `stepDetails` (see RecipeStructure).
                'steps' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['text', 'minutes', 'attention', 'after', 'equipment', 'ovenTemperature'],
                        'properties' => [
                            'text' => ['type' => 'string'],
                            'minutes' => ['type' => 'number'],
                            'attention' => ['type' => 'string', 'enum' => self::ATTENTIONS],
                            'after' => ['type' => 'array', 'items' => ['type' => 'integer']],
                            'equipment' => ['type' => 'string', 'enum' => self::EQUIPMENTS],
                            'ovenTemperature' => ['type' => 'integer'],
                        ],
                    ],
                ],
                'spices' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['label', 'key', 'amount', 'measure', 'step', 'technique', 'how'],
                        'properties' => [
                            'label' => ['type' => 'string'],
                            'key' => ['type' => 'string'],
                            'amount' => ['type' => 'number'],
                            'measure' => ['type' => 'string', 'enum' => self::MEASURES],
                            'step' => ['type' => 'integer'],
                            'technique' => ['type' => 'string', 'enum' => self::TECHNIQUES],
                            'how' => ['type' => 'string'],
                        ],
                    ],
                ],
                'stockConsumptionProposal' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'additionalProperties' => false,
                        'required' => ['key', 'label', 'quantity', 'unit'],
                        'properties' => [
                            'key' => ['type' => 'string'],
                            'label' => ['type' => 'string'],
                            'quantity' => ['type' => 'number'],
                            'unit' => self::unitEnum(),
                        ],
                    ],
                ],
            ],
        ];
    }

    /**
     * Les découpes, plus « none ».
     *
     * Obligatoire et jamais nulle : un champ facultatif ou nullable se comporte
     * différemment selon le fournisseur, là où une énumération fermée est comprise
     * de la même façon par Claude et par Gemini, qui partagent ce schéma.
     *
     * @return array<string, mixed>
     */
    private static function cutEnum(): array
    {
        return [
            'type' => 'string',
            'enum' => [...FoodCut::toValues(FoodCut::cases()), self::CUT_NONE],
        ];
    }

    /** @return array<string, mixed> */
    private static function unitEnum(): array
    {
        return [
            'type' => 'string',
            'enum' => array_map(
                static fn (\App\Enum\Unit $unit) => $unit->value,
                \App\Enum\Unit::cases(),
            ),
        ];
    }
}
