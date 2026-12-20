<?php

declare(strict_types=1);

namespace App\Enum;

use App\Entity\StockItem;

/**
 * Le niveau d'un pot d'épice, plutôt que son poids.
 *
 * Personne ne pèse son cumin : on regarde le pot. Le niveau se lit sur ce qui
 * existe déjà, `reste / initial` du lot, quelle que soit son unité ; aucun
 * champ n'est enregistré (ADR-2).
 *
 * Contrairement à {@see FillLevel}, dont le ratio porte sur ce qui reste, un
 * niveau d'épice se règle sur la quantité INITIALE : « à moitié » désigne un
 * pot à moitié plein, pas la moitié de ce qu'on croyait avoir.
 */
enum SpiceLevel: string
{
    case Full = 'full';
    case ThreeQuarters = 'three_quarters';
    case Half = 'half';
    case Quarter = 'quarter';
    case AlmostEmpty = 'almost_empty';
    case Empty = 'empty';

    /** Le niveau affiché pour un ratio reste / initial. */
    public static function fromRatio(float $ratio): self
    {
        return match (true) {
            $ratio >= 0.875 => self::Full,
            $ratio >= 0.625 => self::ThreeQuarters,
            $ratio >= 0.375 => self::Half,
            $ratio >= 0.175 => self::Quarter,
            $ratio > 0 => self::AlmostEmpty,
            default => self::Empty,
        };
    }

    /** `reste / initial`, dans l'unité du lot ; 0 quand l'initial est nul. */
    public static function ratioOf(StockItem $item): float
    {
        $initial = $item->getInitialQuantity();

        return $initial > 0 ? $item->getRemainingQuantity() / $initial : 0.0;
    }

    public static function of(StockItem $item): self
    {
        return self::fromRatio(self::ratioOf($item));
    }

    /**
     * The level of a spice kept in several lots: what remains of all of them
     * over what they held, in the base unit of their family. Empty without lots.
     *
     * @param list<StockItem> $lots
     */
    public static function ofLots(array $lots): self
    {
        $initial = 0.0;
        $remaining = 0.0;

        foreach ($lots as $lot) {
            $factor = $lot->getUnit()->factorToBase();
            $initial += $lot->getInitialQuantity() * $factor;
            $remaining += $lot->getRemainingQuantity() * $factor;
        }

        return self::fromRatio($initial > 0 ? $remaining / $initial : 0.0);
    }

    /**
     * Les niveaux qu'on peut choisir pour réajuster un pot.
     *
     * « Vide » n'en fait pas partie : un pot vide se termine, il ne se règle pas.
     *
     * @return list<self>
     */
    public static function adjustable(): array
    {
        return array_values(array_filter(self::cases(), static fn (self $level): bool => null !== $level->targetRatio()));
    }

    /** La part de la quantité initiale qui reste quand on choisit ce niveau ; `null` pour « Vide ». */
    public function targetRatio(): ?float
    {
        return match ($this) {
            self::Full => 1.0,
            self::ThreeQuarters => 0.75,
            self::Half => 0.5,
            self::Quarter => 0.25,
            self::AlmostEmpty => 0.1,
            self::Empty => null,
        };
    }

    public function label(): string
    {
        return match ($this) {
            self::Full => 'Plein',
            self::ThreeQuarters => 'Trois quarts',
            self::Half => 'Moitié',
            self::Quarter => 'Un quart',
            self::AlmostEmpty => 'Presque vide',
            self::Empty => 'Vide',
        };
    }
}
