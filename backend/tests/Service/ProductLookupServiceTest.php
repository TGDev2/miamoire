<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Product;
use App\Repository\ProductRepository;
use App\Service\IngredientKeyGenerator;
use App\Service\OpenFoodFacts\OpenFoodFactsClient;
use App\Service\ProductLookupService;
use App\Service\ProductTraitDetector;
use App\Service\TextNormalizer;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/**
 * Le catalogue est partagé par tous les foyers : la fiche manuelle d'un foyer ne
 * doit jamais masquer celle qu'Open Food Facts connaît pour le même code-barres,
 * sans quoi les allergènes déclarés disparaissent pour tous les autres foyers.
 */
class ProductLookupServiceTest extends TestCase
{
    private const BARCODE = '3017620422003';

    public function testAContributionForAKnownBarcodeDoesNotHideTheOpenFoodFactsSheet(): void
    {
        $stored = null;

        $repository = $this->createMock(ProductRepository::class);
        $repository->method('findOneByBarcode')->willReturnCallback(
            static function () use (&$stored): ?Product {
                return $stored;
            },
        );

        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->method('persist')->willReturnCallback(
            static function (object $entity) use (&$stored): void {
                $stored = $entity;
            },
        );

        $client = new OpenFoodFactsClient(
            new MockHttpClient(static fn (): MockResponse => new MockResponse(
                json_encode([
                    'status' => 'success',
                    'product' => [
                        'product_name_fr' => 'Pâte à tartiner',
                        'brands' => 'Ferrero',
                        'allergens_tags' => ['en:nuts', 'en:milk'],
                    ],
                ], \JSON_THROW_ON_ERROR),
                ['http_code' => 200, 'response_headers' => ['content-type' => 'application/json']],
            )),
            new NullLogger(),
            'https://world.openfoodfacts.org',
            'Miamoire/test',
        );

        $normalizer = new TextNormalizer();
        $service = new ProductLookupService(
            $repository,
            $client,
            new IngredientKeyGenerator($normalizer),
            new ProductTraitDetector($normalizer),
            $entityManager,
            30,
        );

        // Ce que fait POST /api/products pour un foyer quelconque...
        $service->createManual(name: 'Pommes bio', category: 'Fruits', barcode: self::BARCODE);

        // ... puis ce que voit un autre foyer qui scanne ce code-barres.
        $seen = $service->findByBarcode(self::BARCODE);

        self::assertNotNull($seen);
        self::assertContains(
            'en:nuts',
            $seen->getAllergensTags(),
            'catalogue poisoned: a manual sheet shadows the Open Food Facts allergens for every household',
        );
    }
}
