<?php

declare(strict_types=1);

namespace App\Service\Food;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Enum\SpiceLevel;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\Safety\DietaryGuard;

/**
 * What the code says about each spice of a recipe, at the moment its plan is
 * computed: is it in stock, how full is the pot, what it goes with, and — when
 * it is missing or empty — which spice of the stock can stand in for it.
 *
 * Knowledge held by the code ({@see SpiceLexicon}), never asked to the model:
 * opening a recipe calls no model. A substitute is taken from the household's
 * non-empty spices, in the lexicon's order, and never among those its dietary
 * exclusions rule out. Nothing is stored: the advice is recomputed each time.
 */
final class SpiceAdvisor
{
    public function __construct(
        private readonly StockItemRepository $stockItems,
        private readonly HouseholdProductVariantRepository $variants,
        private readonly SpiceRecognizer $recognizer,
    ) {
    }

    /**
     * @param array<string, mixed> $recipe a normalized recipe
     *
     * @return list<array{
     *     label: string,
     *     key: string,
     *     inStock: bool,
     *     level: ?string,
     *     pairsWith: list<string>,
     *     substitute: ?array{key: string, label: string, level: string},
     * }>
     */
    public function advise(Household $household, DietaryGuard $guard, array $recipe): array
    {
        $spices = array_values(array_filter(
            is_array($recipe['spices'] ?? null) ? $recipe['spices'] : [],
            static fn (mixed $spice): bool => is_array($spice) && is_string($spice['label'] ?? null),
        ));

        if ([] === $spices) {
            return []; // A recipe without spices reads no stock.
        }

        ['bySlug' => $bySlug, 'byEntry' => $byEntry] = $this->stockedSpices($household, $guard);

        return array_map(
            fn (array $spice): array => $this->adviceFor($household, $spice, $bySlug, $byEntry),
            $spices,
        );
    }

    /**
     * @param array<string, mixed>                                                     $spice
     * @param array<string, array{variant: HouseholdProductVariant, level: SpiceLevel}> $bySlug
     * @param array<string, array{variant: HouseholdProductVariant, level: SpiceLevel}> $byEntry
     *
     * @return array{label: string, key: string, inStock: bool, level: ?string, pairsWith: list<string>, substitute: ?array{key: string, label: string, level: string}}
     */
    private function adviceFor(Household $household, array $spice, array $bySlug, array $byEntry): array
    {
        $label = (string) $spice['label'];
        $key = is_string($spice['key'] ?? null) ? trim($spice['key']) : '';

        $stocked = '' !== $key ? ($bySlug[$key] ?? null) : null;
        $emptyPot = null;
        if ('' !== $key && null === $stocked) {
            $variant = $this->variants->findOneBySlug($household, $key);
            $emptyPot = null !== $variant && $this->recognizer->isStockSpice($variant) ? $variant : null;
        }

        $entry = null !== $stocked
            ? $this->recognizer->recognizeVariant($stocked['variant'])
            : (null !== $emptyPot ? $this->recognizer->recognizeVariant($emptyPot) : $this->recognizer->recognize($label));

        // Named without a key, but on the shelf under its own name.
        if (null === $stocked && null === $emptyPot && null !== $entry) {
            $stocked = $byEntry[$entry['id']] ?? null;
        }

        return [
            'label' => $label,
            'key' => null !== $stocked ? $stocked['variant']->getSlug() : $key,
            'inStock' => null !== $stocked,
            'level' => null !== $stocked ? $stocked['level']->value : (null !== $emptyPot ? SpiceLevel::Empty->value : null),
            'pairsWith' => $entry['pairsWith'] ?? [],
            'substitute' => null === $stocked && null !== $entry ? $this->substitute($entry, $byEntry) : null,
        ];
    }

    /**
     * The first substitute of the lexicon that the household has, not empty and not excluded.
     *
     * @param array{id: string, substitutes: list<string>}                                $entry
     * @param array<string, array{variant: HouseholdProductVariant, level: SpiceLevel}> $byEntry
     *
     * @return array{key: string, label: string, level: string}|null
     */
    private function substitute(array $entry, array $byEntry): ?array
    {
        foreach ($entry['substitutes'] as $id) {
            $candidate = $byEntry[$id] ?? null;
            if (null !== $candidate && $id !== $entry['id']) {
                return [
                    'key' => $candidate['variant']->getSlug(),
                    'label' => $candidate['variant']->getCulinaryLabel(),
                    'level' => $candidate['level']->value,
                ];
            }
        }

        return null;
    }

    /**
     * The household's non-empty spices, read in one query: by variant slug, and
     * by lexicon entry for those its exclusions allow (the candidates).
     *
     * @return array{
     *     bySlug: array<string, array{variant: HouseholdProductVariant, level: SpiceLevel}>,
     *     byEntry: array<string, array{variant: HouseholdProductVariant, level: SpiceLevel}>,
     * }
     */
    private function stockedSpices(Household $household, DietaryGuard $guard): array
    {
        /** @var array<string, list<StockItem>> $lots */
        $lots = [];
        foreach ($this->stockItems->findAvailable($household) as $lot) {
            if ($this->recognizer->isStockSpice($lot->getVariant())) {
                $lots[(string) $lot->getVariant()->getId()][] = $lot;
            }
        }

        $bySlug = [];
        $byEntry = [];
        foreach ($lots as $variantLots) {
            $variant = $variantLots[0]->getVariant();
            $level = SpiceLevel::ofLots($variantLots);
            if (SpiceLevel::Empty === $level) {
                continue;
            }

            $stocked = ['variant' => $variant, 'level' => $level];
            $bySlug[$variant->getSlug()] = $stocked;

            $entry = $this->recognizer->recognizeVariant($variant);
            if (null !== $entry && null === $guard->inspect($variant->getCulinaryLabel(), 'spiceShelf')) {
                $byEntry[$entry['id']] ??= $stocked;
            }
        }

        return ['bySlug' => $bySlug, 'byEntry' => $byEntry];
    }
}
