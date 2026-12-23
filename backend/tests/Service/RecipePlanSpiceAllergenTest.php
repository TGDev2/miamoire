<?php

declare(strict_types=1);

namespace App\Tests\Service;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Product;
use App\Entity\StockItem;
use App\Enum\ProductSource;
use App\Enum\RecipePlanStatus;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\ProductAllergenAssessor;
use App\Service\Ai\Safety\RecipeSafetyFilter;
use App\Service\Food\FoodTermMatcher;
use App\Service\Food\SpiceAdvisor;
use App\Service\Food\SpiceLexicon;
use App\Service\Food\SpiceRecognizer;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\FefoAllocator;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\TestCase;

/**
 * README « Les exclusions alimentaires sont vérifiées, pas demandées » : the check
 * at confirmation « ne peut pas déduire un aliment exclu ». A spice named by its
 * key in `spices` is deducted from the stock like any other line, so the pot it
 * designates gets the same checks: its allergen record and its real label.
 */
class RecipePlanSpiceAllergenTest extends TestCase
{
    private Household $household;
    private TextNormalizer $normalizer;

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
        $this->normalizer = new TextNormalizer();
    }

    /** Same pot, same allergy, written as an ordinary ingredient: already refused. */
    public function testABlendDeclaringTheAllergenIsRefusedAsAnIngredient(): void
    {
        $recipe = $this->recipe([]);
        $recipe['ingredientsFromInventory'] = [
            ['key' => 'garam-masala', 'label' => 'Garam masala', 'quantity' => 5, 'unit' => 'g', 'essential' => true],
        ];

        self::assertSame(RecipePlanStatus::Incompatible, $this->plan('Garam masala', ['en:mustard'], 'moutarde', $recipe));
    }

    public function testABlendDeclaringTheAllergenIsRefusedAsASpice(): void
    {
        $recipe = $this->recipe([$this->spice('garam-masala', 'Garam masala')]);

        self::assertSame(
            RecipePlanStatus::Incompatible,
            $this->plan('Garam masala', ['en:mustard'], 'moutarde', $recipe),
            'spice pot declaring the excluded allergen is planned as safe',
        );
    }

    public function testASpiceIsJudgedOnTheRealLabelOfItsPot(): void
    {
        $recipe = $this->recipe([$this->spice('graines-de-moutarde', 'Petites graines dorées')]);

        self::assertSame(
            RecipePlanStatus::Incompatible,
            $this->plan('Graines de moutarde', [], 'moutarde', $recipe),
            'spice pot of an excluded food is planned as safe',
        );
    }

    /**
     * @param list<string>         $allergensTags
     * @param array<string, mixed> $recipe
     */
    private function plan(string $name, array $allergensTags, string $allergy, array $recipe): RecipePlanStatus
    {
        $slug = str_replace([' ', 'é'], ['-', 'e'], mb_strtolower($name));
        $product = new Product($name, $slug, ProductSource::OpenFoodFacts);
        $product->setAllergensTags($allergensTags);
        $identity = VariantIdentity::of($slug, Unit::Gram->family(), []);
        $pot = new HouseholdProductVariant($this->household, $name, $identity, $identity->slugBase());
        $pot->setProduct($product);
        $lots = [new StockItem($this->household, $pot, 40, Unit::Gram, StorageLocation::Pantry)];

        $variants = $this->createStub(HouseholdProductVariantRepository::class);
        $variants->method('findOneBySlug')->willReturnCallback(
            static fn (Household $household, string $key) => $key === $slug ? $pot : null,
        );
        $stockItems = $this->createStub(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturn($lots);
        $stockItems->method('findAvailable')->willReturn($lots);
        $recognizer = new SpiceRecognizer(new FoodTermMatcher($this->normalizer), $this->normalizer, new SpiceLexicon());

        $planner = new RecipePlanService(
            new RecipeSafetyFilter(),
            $variants,
            new ProductAllergenAssessor(),
            new FefoAllocator($stockItems, new UnitConverter()),
            $this->normalizer,
            $recognizer,
            new SpiceAdvisor($stockItems, $variants, $recognizer),
        );

        return $planner
            ->plan(new DietaryGuard($this->normalizer, [$allergy]), [$allergy], $this->household, $recipe)
            ->status;
    }

    /**
     * @param list<array<string, mixed>> $spices
     *
     * @return array<string, mixed>
     */
    private function recipe(array $spices): array
    {
        return [
            'recipeName' => 'Riz parfumé',
            'summary' => 'Un riz simple.',
            'ingredientsFromInventory' => [],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Faire cuire le riz.'],
            'stepDetails' => [],
            'spices' => $spices,
            'stockConsumptionProposal' => [],
        ];
    }

    /** @return array<string, mixed> */
    private function spice(string $key, string $label): array
    {
        return [
            'label' => $label, 'key' => $key, 'amount' => 1, 'measure' => 'teaspoon',
            'step' => 1, 'technique' => 'stir_in_off_heat', 'how' => 'Mélanger hors du feu.',
        ];
    }
}
