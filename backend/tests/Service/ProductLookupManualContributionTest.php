<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Product;
use App\Enum\ProductSource;
use App\Repository\ProductRepository;
use App\Service\IngredientKeyGenerator;
use App\Service\OpenFoodFacts\OpenFoodFactsClient;
use App\Service\OpenFoodFacts\OpenFoodFactsUnavailableException;
use App\Service\ProductLookupService;
use App\Service\ProductTraitDetector;
use App\Service\TextNormalizer;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;

/**
 * Une contribution manuelle au catalogue partagé ne s'enregistre que pour un
 * code-barres qu'Open Food Facts ne connaît pas : une fiche connue est rendue
 * telle quelle, et une panne d'Open Food Facts ne fige aucune fiche manuelle.
 */
class ProductLookupManualContributionTest extends TestCase
{
    private const KNOWN_BARCODE = '3017620422003';
    private const UNKNOWN_BARCODE = '2000000000017';

    private ?Product $stored = null;

    public function testAContributionForABarcodeKnownToOpenFoodFactsReturnsTheOpenFoodFactsSheet(): void
    {
        $http = new MockHttpClient(static fn (): MockResponse => new MockResponse(
            json_encode([
                'status' => 'success',
                'product' => [
                    'product_name_fr' => 'Pâte à tartiner',
                    'brands' => 'Ferrero',
                    'allergens_tags' => ['en:nuts', 'en:milk'],
                ],
            ], \JSON_THROW_ON_ERROR),
            ['http_code' => 200, 'response_headers' => ['content-type' => 'application/json']],
        ));
        $service = $this->service($http, $this->recordingEntityManager());

        $product = $service->createManual(name: 'Pommes bio', category: 'Fruits', barcode: self::KNOWN_BARCODE);

        self::assertSame(
            ProductSource::OpenFoodFacts,
            $product->getSource(),
            'a contribution for a barcode Open Food Facts knows must return the Open Food Facts sheet, not a manual one',
        );
        self::assertSame('Pâte à tartiner', $product->getName());

        $seen = $service->findByBarcode(self::KNOWN_BARCODE);

        self::assertNotNull($seen);
        self::assertContains('en:nuts', $seen->getAllergensTags());
    }

    public function testAContributionForABarcodeUnknownToOpenFoodFactsCreatesAManualSheet(): void
    {
        $http = new MockHttpClient(static fn (): MockResponse => new MockResponse(
            '{"status":"failure"}',
            ['http_code' => 404, 'response_headers' => ['content-type' => 'application/json']],
        ));
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->expects(self::once())->method('persist');
        $service = $this->service($http, $entityManager);

        $product = $service->createManual(name: 'Confiture maison', barcode: self::UNKNOWN_BARCODE);

        self::assertSame(ProductSource::Manual, $product->getSource());
        self::assertSame('Confiture maison', $product->getName());
        self::assertSame(self::UNKNOWN_BARCODE, $product->getBarcode());
    }

    public function testAContributionWhileOpenFoodFactsIsUnreachableFreezesNoManualSheet(): void
    {
        $http = new MockHttpClient(static fn (): MockResponse => new MockResponse(
            'Internal Server Error',
            ['http_code' => 500],
        ));
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->expects(self::never())->method('persist');
        $service = $this->service($http, $entityManager);

        $this->expectException(OpenFoodFactsUnavailableException::class);

        $service->createManual(name: 'Confiture maison', barcode: self::UNKNOWN_BARCODE);
    }

    public function testAContributionForABarcodeAlreadyInTheCatalogueReturnsTheExistingSheetWithoutAskingOpenFoodFacts(): void
    {
        $existing = new Product('Confiture de mamie', 'confiture', ProductSource::Manual);
        $existing->setBarcode(self::UNKNOWN_BARCODE);
        $this->stored = $existing;

        $http = new MockHttpClient(static fn (): MockResponse => new MockResponse(
            '{"status":"failure"}',
            ['http_code' => 404],
        ));
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->expects(self::never())->method('persist');
        $service = $this->service($http, $entityManager);

        $product = $service->createManual(name: 'Confiture maison', barcode: self::UNKNOWN_BARCODE);

        self::assertSame($existing, $product);
        self::assertSame('Confiture de mamie', $product->getName());
        self::assertSame(0, $http->getRequestsCount());
    }

    #[DataProvider('missingBarcodes')]
    public function testAContributionWithoutBarcodeCreatesAManualSheetWithoutAskingOpenFoodFacts(?string $barcode): void
    {
        $http = new MockHttpClient(static fn (): MockResponse => new MockResponse(
            '{"status":"failure"}',
            ['http_code' => 404],
        ));
        $service = $this->service($http, $this->recordingEntityManager());

        $product = $service->createManual(name: 'Confiture maison', barcode: $barcode);

        self::assertSame(ProductSource::Manual, $product->getSource());
        self::assertSame('Confiture maison', $product->getName());
        self::assertSame(0, $http->getRequestsCount());
    }

    /** @return iterable<string, array{0: ?string}> */
    public static function missingBarcodes(): iterable
    {
        yield 'no barcode' => [null];
        yield 'empty barcode' => [''];
    }

    private function service(MockHttpClient $http, EntityManagerInterface $entityManager): ProductLookupService
    {
        $repository = $this->createMock(ProductRepository::class);
        $repository->method('findOneByBarcode')->willReturnCallback(fn (): ?Product => $this->stored);

        $normalizer = new TextNormalizer();

        return new ProductLookupService(
            $repository,
            new OpenFoodFactsClient($http, new NullLogger(), 'https://world.openfoodfacts.org', 'Miamoire/test'),
            new IngredientKeyGenerator($normalizer),
            new ProductTraitDetector($normalizer),
            $entityManager,
            30,
        );
    }

    /** An entity manager whose persisted product becomes what the repository finds next. */
    private function recordingEntityManager(): EntityManagerInterface
    {
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->method('persist')->willReturnCallback(function (object $entity): void {
            if ($entity instanceof Product) {
                $this->stored = $entity;
            }
        });

        return $entityManager;
    }
}
