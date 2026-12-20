<?php

declare(strict_types=1);

namespace App\Service\Ai\ChainCheck;

use App\Enum\Unit;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSchema;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\GroceryReturn\ReceiptReader;
use App\Service\GroceryReturn\ReceiptSchema;
use App\Service\Inventory\InventoryDeadlineBucket;
use App\Service\Inventory\InventoryLine;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Les cas d'essai du contrôle de chaîne, fournis par le dépôt : un stock pour
 * les recettes, une image de ticket pour les tickets. Consigne, message et
 * schéma sont ceux de la production, assemblés sans base de données.
 */
final class ChainCheckCases
{
    private const RESOURCES = '/resources/chain-check/';

    public function __construct(
        private readonly RecipeSuggestionService $recipes,
        #[Autowire('%kernel.project_dir%')]
        private readonly string $projectDir,
    ) {
    }

    public function recipeCase(): ChainCheckCase
    {
        $today = new \DateTimeImmutable('today');
        $lines = [];
        $shelf = [];

        foreach ($this->stockItems() as $item) {
            // A spice of the file goes on the shelf, as `prepare()` would put it.
            if (isset($item['spice'])) {
                $shelf[] = [
                    'key' => $item['key'],
                    'ingredient' => $item['label'],
                    'level' => $item['spice']['level'],
                    'lastUsedDaysAgo' => $item['spice']['lastUsedDaysAgo'],
                ];
                continue;
            }

            $days = $item['expiresInDays'];
            $expiresSoon = null !== $days && $days <= 3;
            $useBy = null !== $days ? $today->modify(sprintf('+%d days', $days)) : null;
            $quantity = (float) $item['quantity'];

            $lines[] = new InventoryLine(
                key: $item['key'],
                variantId: 'chain-check-'.$item['key'],
                label: $item['label'],
                name: $item['name'],
                quantity: $quantity,
                unit: Unit::from($item['unit']),
                expiresSoon: $expiresSoon,
                alreadyOpened: false,
                earliestExpiration: $useBy,
                expirationIsEstimated: false,
                quantityIsEstimated: false,
                category: null,
                locations: [],
                lotCount: 1,
                buckets: [new InventoryDeadlineBucket($quantity, $useBy, false, false, $expiresSoon)],
                perishable: $item['perishable'],
            );
        }

        $request = $this->recipes->requestForStock($lines, new RecipeRequest(), $shelf);

        return new ChainCheckCase($request['systemPrompt'], $request['userPayload'], RecipeSchema::definition(), []);
    }

    public function receiptCase(): ChainCheckCase
    {
        $png = $this->read('receipt.png');

        return new ChainCheckCase(
            ReceiptReader::systemPrompt(),
            ReceiptReader::userText(1),
            ReceiptSchema::definition(),
            [['mediaType' => 'image/png', 'data' => base64_encode($png)]],
        );
    }

    /** @return list<array{key: string, label: string, name: string, quantity: int|float, unit: string, expiresInDays: ?int, perishable: bool}> */
    private function stockItems(): array
    {
        try {
            $decoded = json_decode($this->read('recipe-stock.json'), true, 512, \JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new \RuntimeException(sprintf('Fichier d\'essai illisible : %s (%s).', $this->path('recipe-stock.json'), $e->getMessage()), 0, $e);
        }

        if (!is_array($decoded) || !is_array($decoded['items'] ?? null)) {
            throw new \RuntimeException(sprintf('Fichier d\'essai invalide, attendu {"items": [...]} : %s.', $this->path('recipe-stock.json')));
        }

        /** @var list<array{key: string, label: string, name: string, quantity: int|float, unit: string, expiresInDays: ?int, perishable: bool, spice?: array{level: string, lastUsedDaysAgo: ?int}}> */
        return array_values($decoded['items']);
    }

    private function path(string $name): string
    {
        return $this->projectDir.self::RESOURCES.$name;
    }

    private function read(string $name): string
    {
        $path = $this->path($name);
        $content = is_file($path) ? @file_get_contents($path) : false;

        if (false === $content) {
            throw new \RuntimeException(sprintf('Fichier d\'essai introuvable ou illisible : %s.', $path));
        }

        return $content;
    }
}
