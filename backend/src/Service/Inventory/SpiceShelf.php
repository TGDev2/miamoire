<?php

declare(strict_types=1);

namespace App\Service\Inventory;

use App\Entity\Household;
use App\Entity\StockItem;
use App\Enum\SpiceLevel;
use App\Repository\StockItemRepository;
use App\Repository\StockMovementRepository;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\TextNormalizer;

/**
 * The household's spice shelf, as the model reads it.
 *
 * A spice is one fact, said once: it leaves `inventory` and is listed here with
 * what a pot tells — its level — and how long since a recipe last used it, so
 * the model can bring forward a forgotten one. Nothing is stored (ADR-2): the
 * level comes from the lots, the last use from the `StockMovement` history.
 */
final class SpiceShelf
{
    /** How far back a recipe use counts; older, the spice reads as unused. */
    public const HISTORY_DAYS = 180;

    private static ?SpiceRecognizer $labels = null;

    public function __construct(
        private readonly StockItemRepository $stockItems,
        private readonly StockMovementRepository $movements,
        private readonly SpiceRecognizer $recognizer,
    ) {
    }

    /**
     * One entry per non-empty spice among the given lines. The lines come from
     * `InventoryAggregator`, already guarded: an excluded spice is not there.
     *
     * @param list<InventoryLine> $inventory
     *
     * @return list<array{key: string, ingredient: string, level: string, lastUsedDaysAgo: ?int}>
     */
    public function for(Household $household, array $inventory): array
    {
        /** @var array<string, list<StockItem>> $spiceLots */
        $spiceLots = [];
        foreach ($this->stockItems->findAvailable($household) as $lot) {
            if ($this->recognizer->isStockSpice($lot->getVariant())) {
                $spiceLots[(string) $lot->getVariant()->getId()][] = $lot;
            }
        }

        $lines = array_values(array_filter(
            $inventory,
            static fn (InventoryLine $line): bool => isset($spiceLots[$line->variantId])
                && SpiceLevel::Empty !== SpiceLevel::ofLots($spiceLots[$line->variantId]),
        ));

        if ([] === $lines) {
            return [];
        }

        $today = new \DateTimeImmutable('today');
        $uses = $this->movements->findLastRecipeUseByVariant($household, $today->modify(sprintf('-%d days', self::HISTORY_DAYS)));

        return array_map(
            static function (InventoryLine $line) use ($spiceLots, $uses, $today): array {
                $usedAt = $uses[$line->variantId] ?? null;

                return [
                    'key' => $line->key,
                    'ingredient' => $line->label,
                    'level' => SpiceLevel::ofLots($spiceLots[$line->variantId])->label(),
                    'lastUsedDaysAgo' => null === $usedAt ? null : (int) $today->diff($usedAt->setTime(0, 0))->days,
                ];
            },
            $lines,
        );
    }

    /**
     * The inventory lines that are not on the shelf.
     *
     * @param list<InventoryLine>         $inventory
     * @param list<array{key: string}>    $shelf
     *
     * @return list<InventoryLine>
     */
    public static function withoutShelf(array $inventory, array $shelf): array
    {
        $onShelf = array_flip(array_column($shelf, 'key'));

        return array_values(array_filter($inventory, static fn (InventoryLine $line): bool => !isset($onShelf[$line->key])));
    }

    /**
     * The keys a recipe spice may designate in a payload: a key of `spiceShelf`,
     * or the key of an `inventory` line whose label is a spice. A payload written
     * before the shelf existed keeps its spices that way; a plain food key does
     * not designate a jar.
     *
     * @param array<string, mixed> $payload
     *
     * @return list<string>
     */
    public static function spiceKeys(array $payload): array
    {
        $keys = [];

        foreach (is_array($payload['spiceShelf'] ?? null) ? $payload['spiceShelf'] : [] as $entry) {
            if (is_array($entry) && is_string($entry['key'] ?? null)) {
                $keys[] = $entry['key'];
            }
        }

        foreach (is_array($payload['inventory'] ?? null) ? $payload['inventory'] : [] as $line) {
            if (is_array($line) && is_string($line['key'] ?? null) && is_string($line['ingredient'] ?? null)
                && null !== self::labels()->recognize($line['ingredient'])) {
                $keys[] = $line['key'];
            }
        }

        return array_values(array_unique($keys));
    }

    /** A recognizer for pure callers, with the same lexicon the container injects. */
    private static function labels(): SpiceRecognizer
    {
        if (null === self::$labels) {
            $normalizer = new TextNormalizer();
            self::$labels = new SpiceRecognizer(new FoodTermMatcher($normalizer), $normalizer, new SpiceLexicon());
        }

        return self::$labels;
    }
}
