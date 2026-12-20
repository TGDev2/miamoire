<?php

declare(strict_types=1);

namespace App\Service\Stock;

use App\Entity\HouseholdProductVariant;
use App\Enum\SpiceLevel;
use App\Enum\Unit;
use App\Service\UnitConverter;

/**
 * Ce qu'une recette confirmée retire, épices comprises (SPEC §7, « Doses → stock »).
 *
 * Pur : il reçoit ce que la confirmation a lu sous verrou et rend les lignes à
 * déduire. Trois règles :
 *
 * - **une épice ne bloque jamais tant que le pot n'est pas vide** : demandée pour
 *   ce qui reste quand la dose dépasse, marquée plafonnée, jamais comptée comme
 *   manque ; vide ou absente, une ligne à zéro, signalée ;
 * - **la même règle pour une ligne de proposition qui vise une épice** (recette v1,
 *   ancienne application) ; une ligne qui n'est pas une épice garde sa quantité,
 *   et donc le tout ou rien de la confirmation ;
 * - **une épice n'est jamais déduite deux fois** : présente dans `spices` et dans
 *   la proposition, seule la dose de `spices` compte.
 */
final class SpiceConsumptionPlanner
{
    private const EPSILON = 0.0001;

    public function __construct(
        private readonly SpiceDoseTable $doses = new SpiceDoseTable(),
        private readonly UnitConverter $converter = new UnitConverter(),
    ) {
    }

    /**
     * @param list<array<string, mixed>>                                       $spices   les entrées `spices` du document
     * @param list<ConsumptionLine>                                            $proposal la proposition consolidée
     * @param array<string, array{spice: bool, available: float, unit: Unit}> $stock    par clé résolue : épice ou non,
     *                                                                                   ce qui reste et son unité
     *
     * @return list<PlannedConsumption>
     */
    public function plan(array $spices, array $proposal, array $stock): array
    {
        $fromSpices = $this->spiceLines($spices, $stock);
        $lines = [];

        foreach ($proposal as $line) {
            if (isset($fromSpices[$line->key])) {
                continue; // la dose de `spices` gagne.
            }

            $entry = $stock[$line->key] ?? null;

            if (null !== $entry && $entry['spice'] && $this->converter->canConvert($line->unit, $entry['unit'])) {
                $requested = $this->converter->convert($line->quantity, $line->unit, $entry['unit']);
                $lines[] = $this->capped($line->key, $line->label, $requested, $entry);
                continue;
            }

            $lines[] = new PlannedConsumption($line->key, $line->label, $line->quantity, $line->unit, false, false);
        }

        return [...$lines, ...array_values($fromSpices)];
    }

    /**
     * La ligne de réponse d'une épice déduite : les clés d'une ligne ordinaire,
     * pour l'ancienne application, plus le niveau du pot après la déduction.
     *
     * À appeler après la consommation : le niveau se lit sur le dernier lot servi,
     * celui qui reste entamé ; « Vide » quand rien n'a pu être pris.
     *
     * @return array<string, mixed>
     */
    public function responseLine(HouseholdProductVariant $variant, FefoPlan $plan): array
    {
        $allocations = $plan->allocations;
        $last = [] === $allocations ? null : $allocations[\count($allocations) - 1];

        return [
            'key' => $variant->getSlug(),
            'label' => $variant->getCulinaryLabel(),
            'requested' => $plan->requested,
            'applied' => $plan->allocated,
            // Une épice n'est jamais un manque : ce qui n'a pas pu être pris est le fond du pot.
            'shortfall' => 0.0,
            'unit' => $plan->unit->value,
            'quantityWasEstimated' => $plan->drawsOnEstimatedQuantity(),
            'lots' => array_map(
                static fn (FefoAllocation $allocation): array => [
                    'stockItemId' => (string) $allocation->item->getId(),
                    'quantity' => $allocation->quantity,
                    'unit' => $allocation->unit->value,
                    'expirationDate' => $allocation->item->getExpirationDate()?->format('Y-m-d'),
                    'expirationIsEstimated' => $allocation->item->isExpirationEstimated(),
                ],
                $allocations,
            ),
            'spiceLevelAfter' => (null === $last ? SpiceLevel::Empty : SpiceLevel::of($last->item))->value,
        ];
    }

    /**
     * Les doses de `spices` dont la clé désigne une épice du stock, cumulées par clé.
     *
     * @param list<array<string, mixed>>                                       $spices
     * @param array<string, array{spice: bool, available: float, unit: Unit}> $stock
     *
     * @return array<string, PlannedConsumption>
     */
    private function spiceLines(array $spices, array $stock): array
    {
        /** @var array<string, array{label: string, quantity: float}> $doses */
        $doses = [];

        foreach ($spices as $spice) {
            $key = \is_string($spice['key'] ?? null) ? trim($spice['key']) : '';
            $entry = $stock[$key] ?? null;

            if ('' === $key || null === $entry || !$entry['spice']) {
                continue;
            }

            $quantity = is_numeric($spice['amount'] ?? null) && \is_string($spice['measure'] ?? null)
                ? $this->doses->toStockQuantity((float) $spice['amount'], $spice['measure'], $entry['unit'])
                : null;

            if (null === $quantity) {
                continue;
            }

            $doses[$key] = [
                'label' => $doses[$key]['label'] ?? (\is_string($spice['label'] ?? null) ? $spice['label'] : $key),
                'quantity' => ($doses[$key]['quantity'] ?? 0.0) + $quantity,
            ];
        }

        $lines = [];
        foreach ($doses as $key => $dose) {
            $lines[$key] = $this->capped($key, $dose['label'], $dose['quantity'], $stock[$key]);
        }

        return $lines;
    }

    /** @param array{spice: bool, available: float, unit: Unit} $entry */
    private function capped(string $key, string $label, float $requested, array $entry): PlannedConsumption
    {
        $available = max(0.0, $entry['available']);
        $capped = $requested > $available + self::EPSILON;

        return new PlannedConsumption(
            $key,
            $label,
            $capped ? $available : $requested,
            $entry['unit'],
            true,
            $capped,
        );
    }
}
