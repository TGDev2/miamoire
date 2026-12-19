<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\Member;
use App\Enum\StorageLocation;
use App\Service\HouseholdAccessKey;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\Response;

/**
 * La liste du stock porte le niveau des épices : c'est elle que l'application
 * affiche, pas chaque lot.
 */
class SpiceInventorySummaryTest extends WebTestCase
{
    use RequiresDatabase;

    private KernelBrowser $client;

    /** @var array<string, string> */
    private array $server = [];

    protected function setUp(): void
    {
        $this->client = static::createClient();

        /** @var EntityManagerInterface $entityManager */
        $entityManager = static::getContainer()->get(EntityManagerInterface::class);

        $this->skipUnlessDatabaseIsReachable($entityManager);
        $this->purgeDatabase($entityManager);

        /** @var HouseholdAccessKey $keys */
        $keys = static::getContainer()->get(HouseholdAccessKey::class);
        $accessKey = $keys->generate();

        $household = new Household('Foyer de test');
        $household->setAccessKeyHash($keys->hash($accessKey));
        $member = new Member($household, 'Theo');

        $entityManager->persist($household);
        $entityManager->persist($member);
        $entityManager->flush();

        $this->server = [
            'HTTP_X_HOUSEHOLD' => (string) $household->getId(),
            'HTTP_X_HOUSEHOLD_KEY' => $accessKey,
            'HTTP_X_MEMBER' => (string) $member->getId(),
            'CONTENT_TYPE' => 'application/json',
        ];
    }

    public function testTheSummaryLineOfASpiceCarriesTheLevelOfItsPots(): void
    {
        // Deux pots de cumin : un plein (40 g), un presque vide (4 g sur 40) :
        // 44 g sur 80, « Moitié ».
        $this->create(['name' => 'Cumin moulu', 'unit' => 'g', 'spiceLevel' => 'full']);
        $this->create(['name' => 'Cumin moulu', 'unit' => 'g', 'spiceLevel' => 'almost_empty']);
        $this->create(['name' => 'Riz basmati', 'unit' => 'g', 'quantityPerPackage' => 1000]);

        $this->client->request('GET', '/api/inventory/summary', server: $this->server);
        self::assertSame(Response::HTTP_OK, $this->client->getResponse()->getStatusCode());

        $lines = [];
        foreach (json_decode((string) $this->client->getResponse()->getContent(), true)['ingredients'] as $line) {
            $lines[$line['name']] = $line;
        }

        self::assertSame('cumin', $lines['Cumin moulu']['spice']['id'] ?? null);
        self::assertSame('half', $lines['Cumin moulu']['spice']['level']);
        self::assertSame('Moitié', $lines['Cumin moulu']['spice']['levelLabel']);
        self::assertArrayHasKey('spice', $lines['Riz basmati']);
        self::assertNull($lines['Riz basmati']['spice']);
    }

    /** Une épice au niveau « Vide » ne s'ajoute pas, et un aliment ordinaire ne prend pas de niveau. */
    public function testALevelIsRefusedWhenItCannotDescribeAPot(): void
    {
        $this->client->request('POST', '/api/stock-items', server: $this->server, content: json_encode([
            'name' => 'Cumin moulu', 'spiceLevel' => 'empty', 'operationKey' => bin2hex(random_bytes(8)),
        ], \JSON_THROW_ON_ERROR));
        self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->client->getResponse()->getStatusCode());

        $this->client->request('POST', '/api/stock-items', server: $this->server, content: json_encode([
            'name' => 'Riz basmati', 'spiceLevel' => 'half', 'operationKey' => bin2hex(random_bytes(8)),
        ], \JSON_THROW_ON_ERROR));
        self::assertSame(Response::HTTP_UNPROCESSABLE_ENTITY, $this->client->getResponse()->getStatusCode());
    }

    /** @param array<string, mixed> $body */
    private function create(array $body): void
    {
        $this->client->request('POST', '/api/stock-items', server: $this->server, content: json_encode($body + [
            'operationKey' => bin2hex(random_bytes(8)),
            'storageLocation' => StorageLocation::Pantry->value,
        ], \JSON_THROW_ON_ERROR));

        self::assertSame(Response::HTTP_CREATED, $this->client->getResponse()->getStatusCode(), (string) $this->client->getResponse()->getContent());
    }
}
