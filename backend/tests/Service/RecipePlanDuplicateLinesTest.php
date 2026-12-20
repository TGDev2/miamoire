<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Enum\RecipePlanStatus;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipePlanService;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceAdvisor;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\ProductAllergenAssessor;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\TestCase;

/**
 * README « Une confirmation de recette ne peut pas déduire deux fois » (3.
 * Honnêteté) : deux lignes du même ingrédient sont fusionnées avant
 * planification. Le plan montré avant la confirmation doit donc comparer le
 * stock à la somme des lignes, pas à la dernière seulement.
 */
class RecipePlanDuplicateLinesTest extends TestCase
{
    public function testTwoLinesOfTheSameFoodAreAddedUpBeforeCheckingTheStock(): void
    {
        $household = new Household('Foyer de test');
        $normalizer = new TextNormalizer();
        $identity = VariantIdentity::of('riz', Unit::Gram->family(), []);
        $variant = new HouseholdProductVariant($household, 'riz', $identity, $identity->slugBase());
        $lot = new StockItem($household, $variant, 250, Unit::Gram, StorageLocation::Pantry);

        $variants = $this->createMock(HouseholdProductVariantRepository::class);
        $variants->method('findOneBySlug')->willReturn($variant);
        $stockItems = $this->createMock(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturn([$lot]);

        $planner = new RecipePlanService(
            new RecipeSafetyFilter(),
            $variants,
            new ProductAllergenAssessor(),
            new FefoAllocator($stockItems, new UnitConverter()),
            $normalizer,
            new SpiceRecognizer(new FoodTermMatcher($normalizer), $normalizer, new SpiceLexicon()),
            new SpiceAdvisor($stockItems, $variants, new SpiceRecognizer(new FoodTermMatcher($normalizer), $normalizer, new SpiceLexicon())),
        );

        $recipe = [
            'recipeName' => 'Riz pilaf',
            'summary' => 'Un accompagnement.',
            'ingredientsFromInventory' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 300, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Cuire le riz.'],
            // 200 g pour la base + 100 g pour la garniture = 300 g, pour 250 g en stock.
            'stockConsumptionProposal' => [
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 200, 'unit' => 'g'],
                ['key' => 'riz', 'label' => 'Riz', 'quantity' => 100, 'unit' => 'g'],
            ],
        ];

        $plan = $planner->plan(new DietaryGuard($normalizer, []), [], $household, $recipe);

        self::assertSame(
            RecipePlanStatus::NeedsShopping,
            $plan->status,
            'Deux lignes riz 200 g + 100 g doivent etre cumulees : 300 g demandes pour 250 g en stock.',
        );
    }
}
