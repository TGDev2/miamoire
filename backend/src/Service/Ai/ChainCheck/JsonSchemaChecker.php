<?php

declare(strict_types=1);

namespace App\Service\Ai\ChainCheck;

/**
 * Vérifie qu'un document décodé respecte un schéma JSON.
 *
 * Ne connaît que les mots-clés de RecipeSchema et de ReceiptSchema : type,
 * properties, required, additionalProperties, items, enum (et description,
 * ignoré). Tout autre mot-clé lève une exception plutôt que d'être ignoré en
 * silence — un contrôle qui laisse passer sans le dire ne contrôle rien.
 */
final class JsonSchemaChecker
{
    private const IGNORED = ['description'];

    private const SUPPORTED = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum'];

    /**
     * @param array<string, mixed> $schema
     *
     * @return list<string> un message par écart, précédé du chemin ; vide si conforme
     */
    public function check(mixed $data, array $schema): array
    {
        return $this->validate($data, $schema, '$');
    }

    /**
     * @param array<string, mixed> $schema
     *
     * @return list<string>
     */
    private function validate(mixed $data, array $schema, string $path): array
    {
        foreach (array_keys($schema) as $keyword) {
            if (!in_array($keyword, self::SUPPORTED, true) && !in_array($keyword, self::IGNORED, true)) {
                throw new \LogicException(sprintf('Mot-clé de schéma non pris en charge : « %s » (à %s).', $keyword, $path));
            }
        }

        $errors = [];

        if (isset($schema['type'])) {
            $types = (array) $schema['type'];
            if (!array_filter($types, fn (string $type): bool => $this->isType($data, $type))) {
                return [sprintf('%s : type attendu %s, reçu %s.', $path, implode(' ou ', $types), $this->typeOf($data))];
            }
        }

        if (isset($schema['enum']) && !in_array($data, $schema['enum'], true)) {
            $errors[] = sprintf(
                '%s : valeur %s hors de la liste autorisée (%s).',
                $path,
                json_encode($data, \JSON_UNESCAPED_UNICODE | \JSON_PARTIAL_OUTPUT_ON_ERROR),
                implode(', ', array_map(static fn (mixed $value): string => (string) json_encode($value, \JSON_UNESCAPED_UNICODE), $schema['enum'])),
            );
        }

        if (is_array($data) && !array_is_list($data) || ([] === $data && $this->declaresObject($schema))) {
            $errors = [...$errors, ...$this->validateObject($data, $schema, $path)];
        } elseif (is_array($data) && isset($schema['items'])) {
            foreach ($data as $index => $item) {
                $errors = [...$errors, ...$this->validate($item, $schema['items'], sprintf('%s[%d]', $path, $index))];
            }
        }

        return $errors;
    }

    /**
     * @param array<array-key, mixed> $data
     * @param array<string, mixed>    $schema
     *
     * @return list<string>
     */
    private function validateObject(array $data, array $schema, string $path): array
    {
        $errors = [];
        $properties = $schema['properties'] ?? [];

        foreach ($schema['required'] ?? [] as $name) {
            if (!array_key_exists($name, $data)) {
                $errors[] = sprintf('%s : propriété requise absente (%s).', $path, $name);
            }
        }

        foreach ($data as $name => $value) {
            $name = (string) $name;
            $child = $path.'.'.$name;

            if (isset($properties[$name])) {
                $errors = [...$errors, ...$this->validate($value, $properties[$name], $child)];
            } elseif (false === ($schema['additionalProperties'] ?? true)) {
                $errors[] = sprintf('%s : propriété non prévue par le schéma.', $child);
            } elseif (is_array($schema['additionalProperties'] ?? null)) {
                $errors = [...$errors, ...$this->validate($value, $schema['additionalProperties'], $child)];
            }
        }

        return $errors;
    }

    /** @param array<string, mixed> $schema */
    private function declaresObject(array $schema): bool
    {
        return in_array('object', (array) ($schema['type'] ?? []), true);
    }

    private function isType(mixed $data, string $type): bool
    {
        return match ($type) {
            'object' => is_array($data) && (!array_is_list($data) || [] === $data),
            'array' => is_array($data) && array_is_list($data),
            'string' => is_string($data),
            'integer' => is_int($data),
            'number' => is_int($data) || is_float($data),
            'boolean' => is_bool($data),
            'null' => null === $data,
            default => throw new \LogicException(sprintf('Type de schéma non pris en charge : « %s ».', $type)),
        };
    }

    private function typeOf(mixed $data): string
    {
        return match (true) {
            null === $data => 'null',
            is_bool($data) => 'boolean',
            is_int($data) => 'integer',
            is_float($data) => 'number',
            is_string($data) => 'string',
            is_array($data) => array_is_list($data) ? 'array' : 'object',
            default => get_debug_type($data),
        };
    }
}
