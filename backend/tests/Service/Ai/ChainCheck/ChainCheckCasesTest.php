<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\ChainCheck;

use App\Enum\Equipment;
use App\Enum\FoodGroup;
use App\Enum\Unit;
use App\Service\Ai\ChainCheck\ChainCheckCase;
use App\Service\Ai\ChainCheck\ChainCheckCases;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSchema;
use App\Service\Ai\RecipeSuggestionService;
use App\Service\Ai\SeasonalContextFactory;
use App\Service\GroceryReturn\ReceiptReader;
use App\Service\GroceryReturn\ReceiptSchema;
use App\Service\Inventory\InventoryDeadlineBucket;
use App\Service\Inventory\InventoryLine;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Les cas d'essai du contrôle de chaîne : un stock pour les recettes, une image
 * de ticket pour les tickets, avec la vraie consigne et le vrai schéma de chaque
 * tâche. Ni base ni réseau : le noyau ne sert qu'à câbler le service de recettes.
 */
class ChainCheckCasesTest extends KernelTestCase
{
    private const SUFFIX = "\nRéponds uniquement par le JSON demandé, sans texte d'introduction ni bloc de code.";

    private const RECEIPT_TEXT = "Voici le ticket de caisse (1 photo). Réponds uniquement par le JSON demandé, sans texte d'introduction ni bloc de code.";

    private static function backendDir(): string
    {
        return dirname(__DIR__, 4);
    }

    private static function resource(string $name): string
    {
        return self::backendDir().'/resources/chain-check/'.$name;
    }

    private function recipes(): RecipeSuggestionService
    {
        self::bootKernel();
        $service = static::getContainer()->get(RecipeSuggestionService::class);
        self::assertInstanceOf(RecipeSuggestionService::class, $service);

        return $service;
    }

    private function cases(): ChainCheckCases
    {
        return new ChainCheckCases($this->recipes(), self::backendDir());
    }

    /** @return list<array<string, mixed>> */
    private static function stockItems(): array
    {
        self::assertFileExists(self::resource('recipe-stock.json'));
        $raw = file_get_contents(self::resource('recipe-stock.json'));
        self::assertIsString($raw, 'recipe-stock.json doit être lisible.');
        $decoded = json_decode($raw, true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($decoded);
        self::assertIsArray($decoded['items'] ?? null, 'recipe-stock.json doit être un objet {"items": [...]}.');

        return array_values($decoded['items']);
    }

    private function line(string $key, string $label, float $quantity): InventoryLine
    {
        return new InventoryLine(
            key: $key,
            variantId: 'test-'.$key,
            label: $label,
            name: $label,
            quantity: $quantity,
            unit: Unit::Gram,
            expiresSoon: false,
            alreadyOpened: false,
            earliestExpiration: null,
            expirationIsEstimated: false,
            quantityIsEstimated: false,
            category: null,
            locations: [],
            lotCount: 1,
            buckets: [new InventoryDeadlineBucket($quantity, null, false, false, false)],
        );
    }

    /** L'ancienne méthode privée, appelée telle qu'elle existe : la référence de la consigne. */
    private function privateSystemPrompt(RecipeSuggestionService $service, RecipeRequest $request): string
    {
        $season = static::getContainer()->get(SeasonalContextFactory::class)->for(new \DateTimeImmutable('today'));
        $method = new \ReflectionMethod(RecipeSuggestionService::class, 'systemPrompt');

        $prompt = $method->invoke($service, [], null, [], [], $season, $request->equipment, $request->foodGroups);
        self::assertIsString($prompt);

        return $prompt;
    }

    // --- ChainCheckCase ------------------------------------------------------

    public function testChainCheckCaseIsAReadonlyValueObjectWithFourPublicProperties(): void
    {
        $class = new \ReflectionClass(ChainCheckCase::class);

        self::assertTrue($class->isReadOnly());

        $expected = ['systemPrompt' => 'string', 'userPayload' => 'string', 'schema' => 'array', 'images' => 'array'];
        foreach ($expected as $name => $type) {
            self::assertTrue($class->hasProperty($name), sprintf('La propriété %s manque.', $name));
            $property = $class->getProperty($name);
            self::assertTrue($property->isPublic(), sprintf('%s doit être publique.', $name));
            self::assertSame($type, (string) $property->getType(), sprintf('%s doit être de type %s.', $name, $type));
        }
    }

    // --- les fichiers d'essai ------------------------------------------------

    public function testRecipeStockHoldsBetweenEightAndFifteenWellFormedFoods(): void
    {
        $items = self::stockItems();

        self::assertGreaterThanOrEqual(8, count($items));
        self::assertLessThanOrEqual(15, count($items));

        $units = array_map(static fn (Unit $unit): string => $unit->value, Unit::cases());
        $keys = [];
        foreach ($items as $index => $item) {
            $where = sprintf('items[%d]', $index);
            self::assertIsArray($item, $where);

            self::assertIsString($item['key'] ?? null, $where.'.key');
            self::assertMatchesRegularExpression('/^[a-z0-9-]+$/', $item['key'], $where.'.key : minuscules, chiffres et tirets.');
            self::assertNotContains($item['key'], $keys, $where.'.key doit être unique.');
            $keys[] = $item['key'];

            self::assertIsString($item['label'] ?? null, $where.'.label');
            self::assertNotSame('', $item['label'], $where.'.label');
            self::assertIsString($item['name'] ?? null, $where.'.name');
            self::assertNotSame('', $item['name'], $where.'.name');

            self::assertTrue(is_int($item['quantity'] ?? null) || is_float($item['quantity'] ?? null), $where.'.quantity doit être un nombre.');
            self::assertGreaterThan(0, $item['quantity'], $where.'.quantity');

            self::assertContains($item['unit'] ?? null, $units, $where.'.unit doit être une valeur de Unit.');

            self::assertArrayHasKey('expiresInDays', $item, $where.'.expiresInDays');
            self::assertTrue(null === $item['expiresInDays'] || is_int($item['expiresInDays']), $where.'.expiresInDays : entier ou null.');

            self::assertIsBool($item['perishable'] ?? null, $where.'.perishable');
        }
    }

    public function testRecipeStockHasAtLeastTwoFoodsToEatWithinThreeDays(): void
    {
        $soon = array_filter(
            self::stockItems(),
            static fn (array $item): bool => is_int($item['expiresInDays'] ?? null) && $item['expiresInDays'] >= 0 && $item['expiresInDays'] <= 3,
        );

        self::assertGreaterThanOrEqual(2, count($soon));
    }

    public function testReceiptImageIsAReadablePngOfUsableSize(): void
    {
        $path = self::resource('receipt.png');

        self::assertFileExists($path);
        $info = getimagesize($path);
        self::assertIsArray($info, 'getimagesize() doit lire receipt.png.');
        self::assertSame(\IMAGETYPE_PNG, $info[2]);
        self::assertGreaterThanOrEqual(400, $info[0], 'Largeur minimale : 400 px.');
        self::assertGreaterThanOrEqual(600, $info[1], 'Hauteur minimale : 600 px.');
        self::assertLessThan(500_000, filesize($path), 'Moins de 500 Ko.');
    }

    public function testReceiptTextHasATotalLine(): void
    {
        $path = self::resource('receipt.txt');

        self::assertFileExists($path);
        $text = file_get_contents($path);
        self::assertIsString($text);
        self::assertMatchesRegularExpression('/^.*TOTAL.*$/m', $text);
    }

    // --- requestForStock -----------------------------------------------------

    public function testRequestForStockReturnsTheSystemPromptAndTheUserPayload(): void
    {
        $service = $this->recipes();
        $request = new RecipeRequest(
            people: 4,
            equipment: [Equipment::Oven, Equipment::Stovetop],
            foodGroups: [FoodGroup::Vegetable, FoodGroup::Protein],
        );
        $inventory = [
            $this->line('oeuf', 'Œufs', 6.0),
            $this->line('tomate', 'Tomates', 400.0),
        ];

        $result = $service->requestForStock($inventory, $request);

        self::assertSame(['systemPrompt', 'userPayload'], array_keys($result));
        self::assertSame($this->privateSystemPrompt($service, $request).self::SUFFIX, $result['systemPrompt']);

        $payload = json_decode($result['userPayload'], true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);
        self::assertSame(4, $payload['people']);
        self::assertEquals(
            array_map(static fn (InventoryLine $line): array => $line->toAiPayload(), $inventory),
            $payload['inventory'],
            'inventory liste le toAiPayload() de chaque ligne, dans l\'ordre.',
        );
    }

    public function testRequestForStockWritesAccentsWithoutEscaping(): void
    {
        $result = $this->recipes()->requestForStock([$this->line('oeuf', 'Œufs', 6.0)], new RecipeRequest());

        self::assertStringContainsString('Œufs', $result['userPayload']);
        self::assertStringNotContainsString('\u', $result['userPayload']);
    }

    // --- recipeCase ----------------------------------------------------------

    public function testRecipeCaseCarriesTheRecipeSchemaAndNoImage(): void
    {
        $case = $this->cases()->recipeCase();

        self::assertSame(RecipeSchema::definition(), $case->schema);
        self::assertSame([], $case->images);
    }

    public function testRecipeCaseInventoryFollowsTheStockFileKeyForKey(): void
    {
        $items = self::stockItems();
        $case = $this->cases()->recipeCase();

        $payload = json_decode($case->userPayload, true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);
        self::assertTrue(array_is_list($payload['inventory']));
        self::assertTrue(array_is_list($payload['spiceShelf']));

        // Each key of the file once: a spice on the shelf, any other food in the inventory.
        $spices = array_values(array_filter($items, static fn (array $item): bool => isset($item['spice'])));
        self::assertGreaterThanOrEqual(2, count($spices), 'The chain check must exercise the spice shelf.');
        self::assertSame(
            array_column(array_values(array_filter($items, static fn (array $item): bool => !isset($item['spice']))), 'key'),
            array_column($payload['inventory'], 'key'),
        );
        self::assertSame(array_column($spices, 'key'), array_column($payload['spiceShelf'], 'key'));
        self::assertContains(null, array_column($payload['spiceShelf'], 'lastUsedDaysAgo'), 'One spice of the file was never used.');
    }

    public function testRecipeCaseIsWhatRequestForStockProducesForADefaultRequest(): void
    {
        $service = $this->recipes();
        $case = (new ChainCheckCases($service, self::backendDir()))->recipeCase();
        $reference = $service->requestForStock([$this->line('oeuf', 'Œufs', 6.0)], new RecipeRequest());

        // La consigne ne dépend pas de l'inventaire (aucun aliment imposé).
        self::assertSame($reference['systemPrompt'], $case->systemPrompt);

        // Le message : tout sauf le stock (inventory et spiceShelf) est celui de la requête par défaut.
        $actual = json_decode($case->userPayload, true, 512, \JSON_THROW_ON_ERROR);
        $expected = json_decode($reference['userPayload'], true, 512, \JSON_THROW_ON_ERROR);
        unset($actual['inventory'], $expected['inventory'], $actual['spiceShelf'], $expected['spiceShelf']);
        self::assertSame($expected, $actual);
        self::assertSame(
            json_encode(json_decode($case->userPayload, true), \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE),
            $case->userPayload,
            'userPayload est encodé avec JSON_UNESCAPED_UNICODE, sans JSON_UNESCAPED_SLASHES.',
        );
    }

    // --- receiptCase ---------------------------------------------------------

    public function testReceiptCaseCarriesTheReceiptSchemaAndPrompts(): void
    {
        $case = $this->cases()->receiptCase();

        self::assertSame(ReceiptSchema::definition(), $case->schema);
        self::assertSame(ReceiptReader::systemPrompt(), $case->systemPrompt);
        self::assertSame(ReceiptReader::userText(1), $case->userPayload);
        self::assertSame(self::RECEIPT_TEXT, $case->userPayload);
    }

    public function testReceiptCaseCarriesExactlyTheReceiptPngInBase64(): void
    {
        $case = $this->cases()->receiptCase();

        $png = file_get_contents(self::resource('receipt.png'));
        self::assertIsString($png);
        self::assertSame(
            [['mediaType' => 'image/png', 'data' => base64_encode($png)]],
            $case->images,
        );
    }
}
