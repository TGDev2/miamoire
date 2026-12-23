<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\MealPlanEntry;
use App\Entity\Member;
use App\Entity\Product;
use App\Entity\SavedRecipe;
use App\Entity\StockItem;
use App\Enum\ExclusionSeverity;
use App\Enum\MealSlot;
use App\Enum\ProductSource;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\HouseholdAccessKey;
use App\Service\Product\VariantIdentity;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\Response;

/**
 * A recipe a strict allergy excludes, seen through the API: the saved recipe
 * plan and the meal plan say so, and confirming it deducts nothing.
 *
 * Each of the three recipes is caught by a different control: the allergens the
 * product record declares, the missing record, and the real name of a food the
 * recipe calls otherwise. The witnesses show the same recipes accepted by a
 * household without exclusion, so every refusal comes from the exclusion.
 */
class StrictAllergyRecipeFlowTest extends WebTestCase
{
    use RequiresDatabase;

    private KernelBrowser $client;
    private EntityManagerInterface $entityManager;
    private Household $household;
    private Member $member;
    /** @var array<string, string> */
    private array $authenticated;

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
        $this->household = new Household('Foyer de test');
        $this->household->setAccessKeyHash($keys->hash($accessKey));
        $this->member = new Member($this->household, 'Theo');
        $this->entityManager->persist($this->household);
        $this->entityManager->persist($this->member);
        $this->entityManager->flush();

        $this->authenticated = [
            'HTTP_X_HOUSEHOLD' => (string) $this->household->getId(),
            'HTTP_X_HOUSEHOLD_KEY' => $accessKey,
            'HTTP_X_MEMBER' => (string) $this->member->getId(),
            'CONTENT_TYPE' => 'application/json',
        ];

        // Nothing here needs a model.
        $factory = $this->createMock(RecipeGeneratorFactory::class);
        $factory->expects(self::never())->method('create');
        static::getContainer()->set(RecipeGeneratorFactory::class, $factory);
    }

    protected function tearDown(): void
    {
        if (isset($this->entityManager) && $this->entityManager->isOpen()) {
            $this->entityManager->close();
        }

        parent::tearDown();
    }

    /**
     * The three recipes: name of the food in stock, label the recipe writes,
     * allergen tags of its product record (null: typed by hand, no record),
     * then the status expected under a peanut allergy and a part of its reason
     * (null: only the status is expected).
     *
     * The names of the first two hold no peanut word, so that the word check
     * cannot stand in for the record check.
     *
     * @return iterable<string, array{string, string, list<string>|null, string, string|null}>
     */
    public static function excludedRecipes(): iterable
    {
        yield 'the record declares peanuts' => [
            'Garniture', 'Garniture', ['en:peanuts'], 'incompatible', 'contient Arachides',
        ];
        yield 'typed by hand, no record' => [
            'Garniture', 'Garniture', null, 'safety_unknown', null,
        ];
        yield 'peanut butter under another label' => [
            'Beurre de cacahuète', 'Pâte à tartiner', [], 'incompatible', 'ne respecte plus vos exclusions',
        ];
    }

    /**
     * Without any exclusion the same recipes are ready and can be cooked,
     * whichever way the confirmation names them.
     *
     * @param list<string>|null $allergensTags
     */
    #[DataProvider('witnesses')]
    public function testWithoutExclusionTheRecipeIsReadyAndItsConfirmationDeductsTheStock(
        string $stockName,
        string $recipeLabel,
        ?array $allergensTags,
        string $form,
    ): void {
        $lot = $this->lot($stockName, $allergensTags);
        $recipe = self::recipe($lot->getVariant()->getSlug(), $recipeLabel);
        $saved = $this->savedRecipe($recipe);

        self::assertSame('ready', $this->savedPlan($saved)['status']);

        $this->confirm($form, $saved, $recipe, 'strict-allergy-witness-0001');

        self::assertResponseStatusCodeSame(Response::HTTP_OK, (string) $this->client->getResponse()->getContent());
        self::assertEqualsWithDelta(400.0, $this->remainingInDatabase($lot), 0.001, '500 g minus 100 g.');
        // The counters the refusals read as zero do see an accepted confirmation.
        self::assertGreaterThan(0, $this->rowCount('stock_movement'));
        self::assertGreaterThan(0, $this->rowCount('stock_operation'));
    }

    /** @return iterable<string, array{string, string, list<string>|null, string}> */
    public static function witnesses(): iterable
    {
        foreach (self::excludedRecipes() as $case => [$stockName, $recipeLabel, $allergensTags]) {
            foreach (['savedRecipeId', 'recipe'] as $form) {
                yield $case.', by '.$form => [$stockName, $recipeLabel, $allergensTags, $form];
            }
        }
    }

    /** @param list<string>|null $allergensTags */
    #[DataProvider('excludedRecipes')]
    public function testAStrictAllergyRefusesTheRecipeAtThePlanTheMealPlanAndTheConfirmation(
        string $stockName,
        string $recipeLabel,
        ?array $allergensTags,
        string $expectedStatus,
        ?string $expectedReason,
    ): void {
        $lot = $this->lot($stockName, $allergensTags);
        $recipe = self::recipe($lot->getVariant()->getSlug(), $recipeLabel);
        $saved = $this->savedRecipe($recipe);
        $this->planMeal($recipe);

        self::assertSame('ready', $this->savedPlan($saved)['status'], 'Witness: ready before the exclusion.');

        $this->declarePeanutAllergy();

        $plan = $this->savedPlan($saved);
        self::assertSame($expectedStatus, $plan['status']);
        self::assertNotEmpty($plan['reason']);
        if (null !== $expectedReason) {
            self::assertStringContainsString($expectedReason, $plan['reason']);
        }

        $this->client->request('GET', '/api/meal-plan', server: $this->authenticated);
        self::assertResponseIsSuccessful((string) $this->client->getResponse()->getContent());
        $entries = $this->decoded()['entries'];
        self::assertCount(1, $entries);
        self::assertSame($expectedStatus, $entries[0]['plan']['status']);

        foreach (['savedRecipeId', 'recipe'] as $number => $form) {
            $this->confirm($form, $saved, $recipe, 'strict-allergy-refusal-000'.$number);

            $body = (string) $this->client->getResponse()->getContent();
            self::assertResponseStatusCodeSame(Response::HTTP_UNPROCESSABLE_ENTITY, $form.': '.$body);
            $error = $this->decoded()['error'];
            self::assertStringStartsWith('Retrait refusé : ', $error, $form);
            self::assertStringContainsString($plan['reason'], $error, $form);

            self::assertEqualsWithDelta(500.0, $this->remainingInDatabase($lot), 0.001, $form.': nothing is deducted.');
            self::assertSame(0, $this->rowCount('stock_movement'), $form.': no movement.');
            self::assertSame(0, $this->rowCount('stock_operation'), $form.': no operation.');
        }
    }

    // --- Tooling ----------------------------------------------------------------

    /**
     * 500 g of the food, with an Open Food Facts record unless `$allergensTags`
     * is null.
     *
     * @param list<string>|null $allergensTags
     */
    private function lot(string $name, ?array $allergensTags): StockItem
    {
        $identity = VariantIdentity::of($name, Unit::Gram->family(), [], null);
        $variant = new HouseholdProductVariant($this->household, $name, $identity, $identity->slugBase());

        if (null !== $allergensTags) {
            $product = new Product($name, $identity->slugBase(), ProductSource::OpenFoodFacts);
            $product->setAllergensTags($allergensTags);
            $this->entityManager->persist($product);
            $variant->setProduct($product);
        }

        $lot = new StockItem($this->household, $variant, 500, Unit::Gram, StorageLocation::Pantry);
        $this->entityManager->persist($variant);
        $this->entityManager->persist($lot);
        $this->entityManager->flush();

        return $lot;
    }

    /**
     * A recipe that takes 100 g of the food; no other word of it names a food.
     *
     * @return array<string, mixed>
     */
    private static function recipe(string $key, string $label): array
    {
        return [
            'recipeName' => 'Tartines du matin',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 5,
            'summary' => 'Rapide.',
            'includesSideDish' => false,
            'utensils' => ['couteau'],
            'ingredientsFromInventory' => [
                ['key' => $key, 'label' => $label, 'quantity' => 100, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Étaler et servir.'],
            'stepDetails' => [],
            'spices' => [],
            'stockConsumptionProposal' => [
                ['key' => $key, 'label' => $label, 'quantity' => 100, 'unit' => 'g'],
            ],
        ];
    }

    /** @param array<string, mixed> $recipe */
    private function savedRecipe(array $recipe): SavedRecipe
    {
        $saved = new SavedRecipe($this->household, $recipe['recipeName'], $recipe, str_repeat('a', 64), 2, $this->member);
        $this->entityManager->persist($saved);
        $this->entityManager->flush();

        return $saved;
    }

    /** @param array<string, mixed> $recipe */
    private function planMeal(array $recipe): void
    {
        $this->entityManager->persist(
            MealPlanEntry::forSnapshot($this->household, new \DateTimeImmutable('tomorrow'), MealSlot::Dinner, $recipe),
        );
        $this->entityManager->flush();
    }

    private function declarePeanutAllergy(): void
    {
        // Read again: a request has run since the household was built.
        $this->entityManager->clear();
        $household = $this->entityManager->find(Household::class, $this->household->getId());
        self::assertNotNull($household);
        $household->setDietaryExclusions([['label' => 'Arachides', 'severity' => ExclusionSeverity::Allergy->value]]);
        $this->entityManager->flush();
    }

    /** @return array<string, mixed> */
    private function savedPlan(SavedRecipe $saved): array
    {
        $this->client->request('GET', '/api/recipes/saved/'.$saved->getId().'/plan', server: $this->authenticated);
        self::assertResponseIsSuccessful((string) $this->client->getResponse()->getContent());

        return $this->decoded();
    }

    /**
     * Confirms the recipe, named by `savedRecipeId` or sent whole under `recipe`.
     *
     * @param array<string, mixed> $recipe
     */
    private function confirm(string $form, SavedRecipe $saved, array $recipe, string $operationKey): void
    {
        $this->client->request('POST', '/api/recipes/confirm', server: $this->authenticated, content: json_encode([
            'operationKey' => $operationKey,
            'recipeName' => $recipe['recipeName'],
            'stockConsumptionProposal' => $recipe['stockConsumptionProposal'],
            ...('recipe' === $form ? ['recipe' => $recipe] : ['savedRecipeId' => (string) $saved->getId()]),
        ], \JSON_THROW_ON_ERROR));
    }

    /** @return array<string, mixed> */
    private function decoded(): array
    {
        /** @var array<string, mixed> $decoded */
        $decoded = json_decode((string) $this->client->getResponse()->getContent(), true, 512, \JSON_THROW_ON_ERROR);

        return $decoded;
    }

    /** The quantity as the database holds it, whatever the entities in memory say. */
    private function remainingInDatabase(StockItem $lot): float
    {
        return (float) $this->entityManager->getConnection()->fetchOne(
            'SELECT remaining_quantity FROM stock_item WHERE id = ?',
            [(string) $lot->getId()],
        );
    }

    /** Every row of a table of the test database, purged before each test. */
    private function rowCount(string $table): int
    {
        return (int) $this->entityManager->getConnection()->fetchOne(sprintf('SELECT COUNT(*) FROM %s', $table));
    }
}
