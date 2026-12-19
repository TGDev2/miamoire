<?php

declare(strict_types=1);

namespace App\Tests\Service\Stock;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Enum\ProductTrait;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\ProductRepository;
use App\Service\Food\FoodTermMatcher;
use App\Service\Freshness\ShelfLifeEstimator;
use App\Service\IngredientKeyGenerator;
use App\Service\OpenFoodFacts\OpenFoodFactsClient;
use App\Service\Product\VariantIdentity;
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

/**
 * A can put in the pantry without a printed date gets the duration of a can,
 * and the date it gets is still marked as estimated.
 */
class StockIntakeCannedEstimateTest extends TestCase
{
    public function testAnUndatedCanInThePantryIsEstimatedLikeACan(): void
    {
        $household = new Household('Foyer de test');
        $author = new Member($household, 'Alex');

        $unit = Unit::Gram;
        $traits = [ProductTrait::Canned, ProductTrait::Precooked];
        $identity = VariantIdentity::of('haricot vert', $unit->family(), $traits);
        $variant = new HouseholdProductVariant($household, 'Haricots verts en conserve', $identity, $identity->slugBase());

        $item = $this->intake()->addBatch(
            $household,
            $author,
            $variant,
            $unit,
            [
                'numberOfPackages' => 1,
                'quantityPerPackage' => 400.0,
                'storageLocation' => StorageLocation::Pantry,
                'note' => null,
                'quantityIsEstimated' => false,
                'expirationDate' => null,
                'estimateExpiration' => true,
            ],
            [],
        );

        $expected = (new \DateTimeImmutable('today'))->modify('+730 days');

        self::assertNotNull($item->getExpirationDate());
        self::assertSame($expected->format('Y-m-d'), $item->getExpirationDate()->format('Y-m-d'));
        self::assertTrue($item->isExpirationEstimated());
    }

    private function intake(): StockIntake
    {
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $repository = $this->createMock(ProductRepository::class);
        $normalizer = new TextNormalizer();

        $lookup = new ProductLookupService(
            $repository,
            new OpenFoodFactsClient(new MockHttpClient([]), new NullLogger(), 'https://world.openfoodfacts.org', 'Miamoire/test'),
            new IngredientKeyGenerator($normalizer),
            new ProductTraitDetector($normalizer),
            $entityManager,
            30,
        );

        return new StockIntake(
            new StockService($entityManager, new UnitConverter()),
            new ShelfLifeEstimator($normalizer, new FoodTermMatcher($normalizer)),
            $lookup,
            $repository,
        );
    }
}
