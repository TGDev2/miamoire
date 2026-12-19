<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

/**
 * Les deux usages d'un modèle : chacun a sa liste de modèles Gemini et son
 * niveau de réflexion (GEMINI_RECIPE_* et GEMINI_RECEIPT_*).
 */
enum GenerationTask: string
{
    case Recipes = 'recipes';
    case Receipts = 'receipts';
}
