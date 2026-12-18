<?php

declare(strict_types=1);

namespace App\Tests\Service\Stock;

use App\Repository\ProductRepository;
use App\Service\Food\FoodTermMatcher;
use App\Service\Freshness\ShelfLifeEstimator;
use App\Service\IngredientKeyGenerator;
use App\Service\OpenFoodFacts\OpenFoodFactsClient;
use App\Service\ProductLookupService;
use App\Service\ProductTraitDetector;
use App\Service\Stock\StockIntake;
use App\Service\Stock\StockService;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

class StockIntakeCatalogProductTest extends TestCase
{
    /**
     * Open Food Facts says "unknown", then goes down before the manual
     * contribution asks again: the lot still goes in, without a product, and
     * nothing is frozen into the shared catalogue.
     */
    public function testAnOutageBetweenTheTwoLookupsLeavesTheLotWithoutAProduct(): void
    {
        $http = new MockHttpClient([
            new MockResponse('{"status":"failure"}', ['http_code' => 404]),
            new MockResponse('Service Unavailable', ['http_code' => 503]),
        ]);

        $repository = $this->createMock(ProductRepository::class);
        $repository->method('findOneByBarcode')->willReturn(null);

        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->expects(self::never())->method('persist');

        $normalizer = new TextNormalizer();
        $lookup = new ProductLookupService(
            $repository,
            new OpenFoodFactsClient($http, new NullLogger(), 'https://world.openfoodfacts.org', 'Miamoire/test'),
            new IngredientKeyGenerator($normalizer),
            new ProductTraitDetector($normalizer),
            $entityManager,
            30,
        );

        $intake = new StockIntake(
            new StockService($entityManager, new UnitConverter()),
            new ShelfLifeEstimator($normalizer, new FoodTermMatcher($normalizer)),
            $lookup,
            $repository,
        );

        self::assertNull($intake->catalogProduct(null, '2000000000017', 'Confiture maison'));
        self::assertSame(2, $http->getRequestsCount());
    }
}
