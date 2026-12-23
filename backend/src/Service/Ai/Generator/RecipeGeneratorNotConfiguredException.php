<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use App\Exception\StockException;

/** No model can be called until whoever runs the server sets it up: a message for them, not for the table. */
final class RecipeGeneratorNotConfiguredException extends StockException
{
}
