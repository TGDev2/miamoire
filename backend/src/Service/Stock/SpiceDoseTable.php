<?php

declare(strict_types=1);

namespace App\Service\Stock;

use App\Enum\Unit;
use App\Enum\UnitFamily;
use App\Service\UnitConverter;

/**
 * Ce que pèse une dose d'épice, dans l'unité du lot où elle sera prise.
 *
 * Une recette parle en pincées et en cuillères ; le stock compte en grammes, en
 * millilitres ou en pots. La table est tenue par le code (SPEC §7), jamais
 * demandée au modèle : une cuillère à café de cumin pèse la même chose dans
 * toutes les recettes.
 *
 * Un pot compté à la pièce vaut {@see self::POT_GRAMS} grammes, la même
 * contenance que la saisie rapide d'un pot sans poids.
 */
final class SpiceDoseTable
{
    public const POT_GRAMS = 40.0;

    /** @var array<string, float> mesure → grammes */
    private const GRAMS = ['pinch' => 0.3, 'teaspoon' => 2.5, 'tablespoon' => 7.5];

    /** @var array<string, float> mesure → millilitres */
    private const MILLILITERS = ['pinch' => 0.3, 'teaspoon' => 5.0, 'tablespoon' => 15.0];

    public function __construct(private readonly UnitConverter $converter = new UnitConverter())
    {
    }

    /**
     * La quantité du lot que représente `amount` × `measure`, ou `null` si la
     * dose ne se convertit pas dans cette unité (portion, mesure inconnue).
     */
    public function toStockQuantity(float $amount, string $measure, Unit $unit): ?float
    {
        $grams = self::GRAMS[$measure] ?? null;
        $milliliters = self::MILLILITERS[$measure] ?? null;

        if (null === $grams || null === $milliliters || $amount <= 0) {
            return null;
        }

        return match ($unit->family()) {
            UnitFamily::Mass => $this->converter->convert($amount * $grams, Unit::Gram, $unit),
            UnitFamily::Volume => $this->converter->convert($amount * $milliliters, Unit::Milliliter, $unit),
            UnitFamily::Count => $amount * $grams / self::POT_GRAMS,
            UnitFamily::Serving => null,
        };
    }
}
