<?php

declare(strict_types=1);

namespace App\Service\Ai;

/**
 * Splits and checks the structure of a recipe: its steps, their details and
 * its spices.
 *
 * The model writes each step once, as an object. The API keeps serving `steps`
 * as texts — the app already installed reads them so — and adds `stepDetails`,
 * aligned by position and without the text, and `spices`. Three inputs are
 * accepted: steps as objects (the model), texts with `stepDetails` (the served
 * form coming back) and texts alone (a v1 recipe, an old import block).
 *
 * The structure is the model's claim, checked here. A broken one is dropped as
 * a whole (`stepDetails: []`) — never the recipe, which is still read in the
 * written order. Pure: no database, no household.
 */
final class RecipeStructure
{
    public const MAX_STEPS = 40;
    public const MAX_SPICES = 15;

    private const MAX_STEP_LENGTH = 1000;
    private const MAX_MINUTES = 1440;
    private const MIN_OVEN_TEMPERATURE = 30;
    private const MAX_OVEN_TEMPERATURE = 300;
    private const MIN_SPICE_AMOUNT = 0.25;
    private const MAX_SPICE_AMOUNT = 6;
    private const MAX_HOW_LENGTH = 160;
    private const MAX_LABEL_LENGTH = 200;

    /**
     * @param array<string, mixed> $recipe a raw recipe, in any of the three forms
     *
     * @return array{steps: list<string>, stepDetails: list<array<string, mixed>>, spices: list<array<string, mixed>>}
     */
    public static function fromRecipe(array $recipe): array
    {
        [$steps, $details] = self::steps($recipe['steps'] ?? null, $recipe['stepDetails'] ?? null);

        return [
            'steps' => $steps,
            'stepDetails' => $details,
            'spices' => self::spices($recipe['spices'] ?? null, count($steps)),
        ];
    }

    /**
     * Resets to `""` the key of every spice that is not among the given keys.
     *
     * Used where the household is known: a key that designates nothing in its
     * stock would make the app look for a jar that does not exist.
     *
     * @param list<array<string, mixed>> $spices normalized spices
     * @param list<string>               $knownKeys
     *
     * @return list<array<string, mixed>>
     */
    public static function withKnownSpiceKeys(array $spices, array $knownKeys): array
    {
        $known = array_flip($knownKeys);

        return array_map(
            static function (array $spice) use ($known): array {
                if (!isset($known[$spice['key']])) {
                    $spice['key'] = '';
                }

                return $spice;
            },
            $spices,
        );
    }

    /**
     * @return array{list<string>, list<array<string, mixed>>}
     */
    private static function steps(mixed $steps, mixed $stepDetails): array
    {
        if (!is_array($steps) || [] === $steps) {
            return [[], []];
        }

        $entries = array_values($steps);
        $objects = array_filter($entries, 'is_array');

        // A list mixing texts and objects has no reliable positions: the texts
        // are kept, the structure is not.
        if ([] !== $objects && count($objects) !== count($entries)) {
            $texts = array_map(
                static fn (mixed $entry): mixed => is_array($entry) ? ($entry['text'] ?? null) : $entry,
                $entries,
            );

            return [self::texts($texts)[0], []];
        }

        if ([] !== $objects) {
            [$texts, $complete] = self::texts(array_map(static fn (array $step): mixed => $step['text'] ?? null, $entries));

            return [$texts, $complete ? self::details($entries) : []];
        }

        [$texts, $complete] = self::texts($entries);

        if (!$complete || !is_array($stepDetails) || count($stepDetails) !== count($entries)) {
            return [$texts, []];
        }

        return [$texts, self::details(array_values($stepDetails))];
    }

    /**
     * The step texts, exactly as the v1 normalizer wrote them, and whether
     * every entry gave one — when one is lost, positions no longer match.
     *
     * @param list<mixed> $entries
     *
     * @return array{list<string>, bool}
     */
    private static function texts(array $entries): array
    {
        $texts = array_values(array_filter(array_map(
            static fn (mixed $step): ?string => is_string($step) ? mb_substr(trim($step), 0, self::MAX_STEP_LENGTH) : null,
            array_slice($entries, 0, self::MAX_STEPS),
        )));

        return [$texts, count($texts) === count($entries)];
    }

    /**
     * The checked details, or `[]` when one rule of SPEC §4.3 is broken.
     *
     * @param list<mixed> $entries one per step, in order
     *
     * @return list<array<string, mixed>>
     */
    private static function details(array $entries): array
    {
        $count = count($entries);
        $details = [];

        foreach ($entries as $index => $entry) {
            $detail = is_array($entry) ? self::detail($entry, $index + 1, $count) : null;

            if (null === $detail) {
                return [];
            }

            $details[] = $detail;
        }

        return self::hasCycle($details) ? [] : $details;
    }

    /**
     * @param array<array-key, mixed> $entry
     *
     * @return array{minutes: int|float, attention: string, after: list<int>, equipment: string, ovenTemperature: int}|null
     */
    private static function detail(array $entry, int $position, int $count): ?array
    {
        $minutes = self::number($entry['minutes'] ?? null);
        $attention = $entry['attention'] ?? null;
        $equipment = $entry['equipment'] ?? null;

        if (null === $minutes || $minutes < 0 || $minutes > self::MAX_MINUTES
            || !in_array($attention, RecipeSchema::ATTENTIONS, true)
            || !in_array($equipment, RecipeSchema::EQUIPMENTS, true)
            || ('passive' === $attention && $minutes <= 0)
            || !is_array($entry['after'] ?? null)) {
            return null;
        }

        $after = [];
        foreach ($entry['after'] as $previous) {
            $previous = self::integer($previous);

            if (null === $previous || $previous < 1 || $previous > $count || $previous === $position) {
                return null;
            }

            $after[] = $previous;
        }
        $after = array_values(array_unique($after));
        sort($after);

        // A temperature only means something for the oven.
        $temperature = 0;
        if ('oven' === $equipment) {
            $temperature = self::integer($entry['ovenTemperature'] ?? null);

            if (null === $temperature || (0 !== $temperature
                && ($temperature < self::MIN_OVEN_TEMPERATURE || $temperature > self::MAX_OVEN_TEMPERATURE))) {
                return null;
            }
        }

        return [
            'minutes' => $minutes,
            'attention' => $attention,
            'after' => $after,
            'equipment' => $equipment,
            'ovenTemperature' => $temperature,
        ];
    }

    /**
     * @param list<array{after: list<int>}> $details
     */
    private static function hasCycle(array $details): bool
    {
        // 0 = not visited, 1 = on the current path, 2 = done.
        $state = array_fill(1, count($details), 0);

        $visit = static function (int $step) use (&$visit, &$state, $details): bool {
            if (1 === $state[$step]) {
                return true;
            }

            if (2 === $state[$step]) {
                return false;
            }

            $state[$step] = 1;
            foreach ($details[$step - 1]['after'] as $previous) {
                if ($visit($previous)) {
                    return true;
                }
            }
            $state[$step] = 2;

            return false;
        };

        foreach (array_keys($state) as $step) {
            if ($visit($step)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @return list<array{label: string, key: string, amount: int|float, measure: string, step: int, technique: string, how: string}>
     */
    private static function spices(mixed $entries, int $stepCount): array
    {
        if (!is_array($entries)) {
            return [];
        }

        $spices = [];

        foreach ($entries as $entry) {
            if (count($spices) >= self::MAX_SPICES) {
                break;
            }

            if (!is_array($entry)) {
                continue;
            }

            $label = is_string($entry['label'] ?? null) ? mb_substr(trim($entry['label']), 0, self::MAX_LABEL_LENGTH) : '';
            $measure = $entry['measure'] ?? null;
            $technique = $entry['technique'] ?? null;

            if ('' === $label
                || !in_array($measure, RecipeSchema::MEASURES, true)
                || !in_array($technique, RecipeSchema::TECHNIQUES, true)) {
                continue;
            }

            $amount = self::number($entry['amount'] ?? null) ?? self::MIN_SPICE_AMOUNT;
            $amount = min(self::MAX_SPICE_AMOUNT, max(self::MIN_SPICE_AMOUNT, round($amount * 4) / 4));
            $step = self::integer($entry['step'] ?? null);

            $spices[] = [
                'label' => $label,
                'key' => is_string($entry['key'] ?? null) ? trim($entry['key']) : '',
                'amount' => self::number($amount),
                'measure' => $measure,
                'step' => null !== $step && $step >= 1 && $step <= $stepCount ? $step : 0,
                'technique' => $technique,
                'how' => is_string($entry['how'] ?? null) ? mb_substr(trim($entry['how']), 0, self::MAX_HOW_LENGTH) : '',
            ];
        }

        return $spices;
    }

    /**
     * A JSON number in one canonical type — an integer when it is whole — so
     * that a recipe normalized twice, or stored and read back, hashes the same.
     */
    private static function number(mixed $value): int|float|null
    {
        if (!is_int($value) && !is_float($value)) {
            return null;
        }

        if (!is_finite((float) $value)) {
            return null;
        }

        $value = round((float) $value, 2);

        return floor($value) === $value && abs($value) < \PHP_INT_MAX ? (int) $value : $value;
    }

    private static function integer(mixed $value): ?int
    {
        $number = self::number($value);

        return is_int($number) ? $number : null;
    }
}
