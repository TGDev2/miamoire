<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\Member;
use App\Entity\StockMovement;
use App\Enum\MovementType;
use App\Enum\StorageLocation;
use App\Repository\StockItemRepository;
use App\Service\HouseholdAccessKey;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\Response;

/**
 * Les épices par l'API : réajuster un pot d'un geste, saisir un pot sans le
 * peser, et les valeurs de référence qui décrivent niveaux et épices.
 */
class SpiceLevelApiTest extends WebTestCase
{
    use RequiresDatabase;

    private KernelBrowser $client;
    private EntityManagerInterface $entityManager;

    /** @var array<string, string> */
    private array $server = [];

    protected function setUp(): void
    {
        $this->client = static::createClient();

        /** @var EntityManagerInterface $entityManager */
        $entityManager = static::getContainer()->get(EntityManagerInterface::class);
        $this->entityManager = $entityManager;

        $this->skipUnlessDatabaseIsReachable($this->entityManager);
        $this->purgeDatabase($this->entityManager);

        /** @var HouseholdAccessKey $keys */
        $keys = static::getContainer()->get(HouseholdAccessKey::class);
        $accessKey = $keys->generate();

        $household = new Household('Foyer de test');
        $household->setAccessKeyHash($keys->hash($accessKey));
        $member = new Member($household, 'Theo');

        $this->entityManager->persist($household);
        $this->entityManager->persist($member);
        $this->entityManager->flush();

        $this->server = [
            'HTTP_X_HOUSEHOLD' => (string) $household->getId(),
            'HTTP_X_HOUSEHOLD_KEY' => $accessKey,
            'HTTP_X_MEMBER' => (string) $member->getId(),
            'CONTENT_TYPE' => 'application/json',
        ];
    }

    // --- Réajuster d'un geste -------------------------------------------------

    public function testASpicePotIsReadjustedByLevel(): void
    {
        $created = $this->createStockItem(['name' => 'Cumin moulu', 'quantityPerPackage' => 40, 'unit' => 'g']);

        $response = $this->correct($created, ['spiceLevel' => 'quarter', 'expectedRevision' => $created['revision']]);

        self::assertSame(Response::HTTP_OK, $response['status'], '`spiceLevel` doit être accepté par la correction : '.json_encode($response['body'], \JSON_UNESCAPED_UNICODE));
        self::assertEqualsWithDelta(10.0, $response['body']['remainingQuantity'], 0.001, 'Un quart d\'un pot de 40 g.');
        self::assertTrue($response['body']['quantityIsEstimated']);

        $corrections = array_values(array_filter(
            $this->movements($created['id']),
            static fn (StockMovement $movement): bool => MovementType::Correction === $movement->getType(),
        ));
        self::assertCount(1, $corrections, 'Exactement un mouvement de correction.');
        self::assertEqualsWithDelta(-30.0, $corrections[0]->getQuantity(), 0.001);
        self::assertSame('Niveau : Un quart', $corrections[0]->getReason());
    }

    public function testALevelIsRefusedInFrenchForAFoodThatIsNotASpice(): void
    {
        $created = $this->createStockItem(['name' => 'Riz basmati', 'quantityPerPackage' => 1000, 'unit' => 'g']);

        $response = $this->correct($created, ['spiceLevel' => 'half', 'expectedRevision' => $created['revision']]);

        self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $response['status'], 'Un niveau d\'épice sur un lot qui n\'est pas une épice doit être refusé en 422 : '.json_encode($response['body'], \JSON_UNESCAPED_UNICODE));
        $message = $response['body']['error'] ?? null;
        self::assertIsString($message, 'Le refus doit porter un message.');
        self::assertTrue(self::looksFrench($message), sprintf('Le message doit être en français : « %s ».', $message));
        self::assertEqualsWithDelta(1000.0, $this->remainingInDatabase($created['id']), 0.001, 'Rien ne doit avoir changé.');
    }

    /** Non-régression : l'estimation approximative existante ne change pas. */
    public function testAFillLevelKeepsItsCurrentBehaviour(): void
    {
        $created = $this->createStockItem(['name' => 'Riz basmati', 'quantityPerPackage' => 1000, 'unit' => 'g']);

        $response = $this->correct($created, ['fillLevel' => 'half']);

        self::assertSame(Response::HTTP_OK, $response['status'], json_encode($response['body'], \JSON_UNESCAPED_UNICODE));
        self::assertEqualsWithDelta(500.0, $response['body']['remainingQuantity'], 0.001);
        self::assertTrue($response['body']['quantityIsEstimated']);
    }

    /** Non-régression : la correction par quantité exacte ne change pas, épice ou non. */
    public function testAnExactQuantityKeepsItsCurrentBehaviour(): void
    {
        $created = $this->createStockItem(['name' => 'Cumin moulu', 'quantityPerPackage' => 40, 'unit' => 'g']);

        $response = $this->correct($created, ['quantity' => 15, 'unit' => 'g', 'expectedRevision' => $created['revision']]);

        self::assertSame(Response::HTTP_OK, $response['status'], json_encode($response['body'], \JSON_UNESCAPED_UNICODE));
        self::assertEqualsWithDelta(15.0, $response['body']['remainingQuantity'], 0.001);
    }

    // --- Saisie rapide sans poids ---------------------------------------------

    public function testANewSpiceIsAddedAsOnePotByLevel(): void
    {
        $item = $this->createStockItem(['name' => 'Curcuma', 'spiceLevel' => 'half']);

        self::assertSame('piece', $item['unit']);
        self::assertEqualsWithDelta(1.0, $item['initialQuantity'], 0.001, 'Une nouvelle épice saisie par niveau est un pot de 1 pièce.');
        self::assertEqualsWithDelta(0.5, $item['remainingQuantity'], 0.001, 'Le reste du pot doit suivre le niveau saisi (moitié).');
        self::assertTrue($item['quantityIsEstimated']);
        self::assertTrue($this->hasAddition($item['id']), 'L\'ajout du pot doit être journalisé.');
    }

    /** @return iterable<string, array{string, string, float, string, float, float}> */
    public static function existingVariants(): iterable
    {
        yield 'masse : 40 g' => ['Cumin moulu', 'g', 100, 'three_quarters', 40, 30];
        yield 'volume : 50 ml' => ['Paprika fumé', 'ml', 100, 'full', 50, 50];
        yield 'pieces : 1' => ['Cannelle en bâton', 'piece', 3, 'quarter', 1, 0.25];
    }

    /** Le pot suit la famille d'unité de la variante visée, sans erreur de famille. */
    #[\PHPUnit\Framework\Attributes\DataProvider('existingVariants')]
    public function testASpiceAddedByLevelFollowsTheUnitOfItsExistingVariant(
        string $name,
        string $unit,
        float $firstQuantity,
        string $level,
        float $pot,
        float $remaining,
    ): void {
        $first = $this->createStockItem(['name' => $name, 'quantityPerPackage' => $firstQuantity, 'unit' => $unit]);

        // Sans `spiceLevel`, la création ne change pas.
        self::assertSame($unit, $first['unit']);
        self::assertEqualsWithDelta($firstQuantity, $first['initialQuantity'], 0.001);
        self::assertEqualsWithDelta($firstQuantity, $first['remainingQuantity'], 0.001);
        self::assertFalse($first['quantityIsEstimated']);

        $item = $this->createStockItem(['name' => $name, 'unit' => $unit, 'spiceLevel' => $level]);

        self::assertSame($first['variant']['key'], $item['variant']['key'], 'Le pot rejoint la variante existante.');
        self::assertSame($unit, $item['unit']);
        self::assertEqualsWithDelta($pot, $item['initialQuantity'], 0.001, sprintf('Un pot saisi par niveau dans une variante en %s doit valoir %s.', $unit, $pot));
        self::assertEqualsWithDelta($remaining, $item['remainingQuantity'], 0.001, sprintf('Le reste du pot doit suivre le niveau saisi (%s).', $level));
        self::assertTrue($item['quantityIsEstimated']);
        self::assertTrue($this->hasAddition($item['id']), 'L\'ajout du pot doit être journalisé.');
    }

    // --- Valeurs de référence -------------------------------------------------

    public function testTheReferenceDescribesSpiceLevelsAndSpicesWithoutLosingAnyKey(): void
    {
        $this->client->request('GET', '/api/reference', server: $this->server);
        self::assertSame(Response::HTTP_OK, $this->client->getResponse()->getStatusCode());
        $reference = json_decode((string) $this->client->getResponse()->getContent(), true);

        foreach ([
            'units', 'storageLocations', 'fillLevels', 'productTraits', 'productCuts', 'allergens',
            'categories', 'mealTypes', 'mealTemperatures', 'foodGroups', 'equipment',
        ] as $existing) {
            self::assertArrayHasKey($existing, $reference, sprintf('La clé existante `%s` a disparu.', $existing));
        }

        self::assertArrayHasKey('spiceLevels', $reference, '`spiceLevels` manque dans la référence.');
        $levels = [];
        foreach ($reference['spiceLevels'] as $level) {
            $levels[$level['value']] = $level;
        }
        foreach ([
            'full' => ['Plein', 1.0],
            'three_quarters' => ['Trois quarts', 0.75],
            'half' => ['Moitié', 0.5],
            'quarter' => ['Un quart', 0.25],
            'almost_empty' => ['Presque vide', 0.1],
        ] as $value => [$label, $ratio]) {
            self::assertArrayHasKey($value, $levels, sprintf('Le niveau `%s` manque.', $value));
            self::assertSame($label, $levels[$value]['label']);
            self::assertEqualsWithDelta($ratio, $levels[$value]['ratio'] ?? $levels[$value]['targetRatio'] ?? null, 0.001);
        }

        self::assertArrayHasKey('spices', $reference, '`spices` manque dans la référence.');
        self::assertNotEmpty($reference['spices']);
        foreach ($reference['spices'] as $spice) {
            self::assertIsString($spice['id'] ?? null);
            self::assertIsString($spice['label'] ?? null);
            self::assertIsArray($spice['synonyms'] ?? null);
            self::assertContains($spice['kind'] ?? null, ['spice', 'herb', 'blend']);
        }
    }

    public function testTheStockItemOfASpiceCarriesItsLevelThroughTheApi(): void
    {
        $item = $this->createStockItem(['name' => 'Cumin moulu', 'quantityPerPackage' => 40, 'unit' => 'g']);
        $riz = $this->createStockItem(['name' => 'Riz basmati', 'quantityPerPackage' => 1000, 'unit' => 'g']);

        self::assertIsArray($item['spice'] ?? null, 'Un lot d\'épice doit porter `spice`.');
        self::assertSame('full', $item['spice']['level']);
        self::assertSame('Plein', $item['spice']['levelLabel']);
        self::assertContains($item['spice']['kind'], ['spice', 'herb', 'blend']);
        self::assertIsString($item['spice']['id']);
        self::assertArrayHasKey('spice', $riz);
        self::assertNull($riz['spice']);
    }

    // --- Témoins positifs de l'outillage de ce test ---------------------------

    /** Un ajout ordinaire, qui existe déjà, est bien vu comme journalisé. */
    public function testTheAdditionDetectorSeesAnOrdinaryAddition(): void
    {
        $item = $this->createStockItem(['name' => 'Riz basmati', 'quantityPerPackage' => 1000, 'unit' => 'g']);

        self::assertTrue($this->hasAddition($item['id']));
    }

    /** Un message d'erreur français qui existe déjà est reconnu ; un anglais ne l'est pas. */
    public function testTheFrenchDetectorRecognizesAnExistingMessage(): void
    {
        self::assertTrue(self::looksFrench('Ce lot a été modifié entre-temps : revoyez son état avant de recommencer.'));
        self::assertTrue(self::looksFrench('Un aliment ne peut pas être enregistré sans nom.'));
        self::assertFalse(self::looksFrench('This item is not a spice.'));
    }

    // --- Outillage -------------------------------------------------------------

    /** Un message est jugé français s'il porte un accent ou un mot outil courant du français. */
    public static function looksFrench(string $message): bool
    {
        return 1 === preg_match("/[éèêàâçùûôî]|\\b(le|la|les|un|une|des|ce|cet|cette|est|pas|pour|de|du)\\b/iu", $message);
    }

    /**
     * @param array<string, mixed> $body
     *
     * @return array<string, mixed> le premier lot créé
     */
    private function createStockItem(array $body): array
    {
        $this->client->request(
            'POST',
            '/api/stock-items',
            server: $this->server,
            content: json_encode($body + [
                'operationKey' => bin2hex(random_bytes(8)),
                'storageLocation' => StorageLocation::Pantry->value,
            ], \JSON_THROW_ON_ERROR),
        );

        $response = $this->client->getResponse();
        self::assertSame(Response::HTTP_CREATED, $response->getStatusCode(), (string) $response->getContent());

        return json_decode((string) $response->getContent(), true)['items'][0];
    }

    /**
     * @param array<string, mixed> $item
     * @param array<string, mixed> $body
     *
     * @return array{status: int, body: array<string, mixed>}
     */
    private function correct(array $item, array $body): array
    {
        $this->client->request(
            'POST',
            sprintf('/api/stock-items/%s/correct', $item['id']),
            server: $this->server,
            content: json_encode($body + ['operationKey' => bin2hex(random_bytes(8))], \JSON_THROW_ON_ERROR),
        );

        $response = $this->client->getResponse();

        return [
            'status' => $response->getStatusCode(),
            'body' => (array) json_decode((string) $response->getContent(), true),
        ];
    }

    /** @return list<StockMovement> */
    private function movements(string $itemId): array
    {
        $this->entityManager->clear();
        $item = $this->entityManager->getRepository(\App\Entity\StockItem::class)->find($itemId);
        self::assertNotNull($item);

        /** @var list<StockMovement> $movements */
        $movements = $this->entityManager->getRepository(StockMovement::class)->findBy(['stockItem' => $item]);

        return $movements;
    }

    private function hasAddition(string $itemId): bool
    {
        foreach ($this->movements($itemId) as $movement) {
            if (MovementType::Addition === $movement->getType()) {
                return true;
            }
        }

        return false;
    }

    private function remainingInDatabase(string $itemId): float
    {
        $this->entityManager->clear();
        /** @var StockItemRepository $items */
        $items = static::getContainer()->get(StockItemRepository::class);
        $item = $items->find($itemId);
        self::assertNotNull($item);

        return $item->getRemainingQuantity();
    }
}
