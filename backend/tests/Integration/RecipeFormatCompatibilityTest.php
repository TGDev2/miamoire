<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Entity\SavedRecipe;
use App\Entity\StockItem;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\HouseholdAccessKey;
use App\Service\Product\VariantIdentity;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\Response;

/**
 * The recipe format v2, seen by the app already installed (39c1e9e).
 *
 * That app reads `steps` as a list of texts, saves recipes with steps as
 * texts and opens recipes saved in v1, which are never rewritten. Through the
 * API, it must still save, open, plan, cook, import and confirm as before.
 */
class RecipeFormatCompatibilityTest extends WebTestCase
{
    use RequiresDatabase;

    private const FIXTURES = __DIR__.'/../Fixtures/legacy-app/';

    private KernelBrowser $client;
    private EntityManagerInterface $entityManager;
    private Household $household;
    private Member $theo;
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
        $this->theo = new Member($this->household, 'Theo');
        $this->entityManager->persist($this->household);
        $this->entityManager->persist($this->theo);
        $this->entityManager->flush();

        $this->authenticated = [
            'HTTP_X_HOUSEHOLD' => (string) $this->household->getId(),
            'HTTP_X_HOUSEHOLD_KEY' => $accessKey,
            'HTTP_X_MEMBER' => (string) $this->theo->getId(),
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

    public function testTheOldSaveBodyIsSavedAndServedWithTextSteps(): void
    {
        $body = (string) file_get_contents(self::FIXTURES.'save-recipe.json');
        $sent = json_decode($body, true, 512, \JSON_THROW_ON_ERROR)['recipe']['steps'];

        $this->client->request('POST', '/api/recipes/saved', server: $this->authenticated, content: $body);
        self::assertResponseStatusCodeSame(Response::HTTP_CREATED, (string) $this->client->getResponse()->getContent());

        $saved = $this->decoded();
        self::assertSame($sent, $saved['recipe']['steps']);

        $this->client->request('GET', '/api/recipes/saved/'.$saved['id'], server: $this->authenticated);
        self::assertResponseIsSuccessful();
        self::assertSame($sent, $this->decoded()['recipe']['steps']);
    }

    public function testASavedV1RecipeOpensPlansAndConfirmsAsBefore(): void
    {
        $recipe = self::fixture('saved-recipe-v1.json');
        $eggs = $this->stock('oeuf', 6.0, Unit::Piece);
        $potatoes = $this->stock('pomme-de-terre', 1000.0);
        self::assertSame(['oeuf', 'pomme-de-terre'], [$eggs, $potatoes], 'the fixture keys are the stocked slugs');

        $saved = new SavedRecipe($this->household, $recipe['recipeName'], $recipe, str_repeat('b', 64), 1, $this->theo);
        $this->entityManager->persist($saved);
        $this->entityManager->flush();
        $id = (string) $saved->getId();

        $this->client->request('GET', '/api/recipes/saved/'.$id, server: $this->authenticated);
        self::assertResponseIsSuccessful();
        $served = $this->decoded();
        self::assertSame(1, $served['schemaVersion']);
        self::assertSame($recipe, $served['recipe'], 'a v1 recipe is served as it was saved');

        $this->client->request('GET', '/api/recipes/saved/'.$id.'/plan', server: $this->authenticated);
        self::assertResponseIsSuccessful();
        self::assertSame('ready', $this->decoded()['status']);

        $this->client->request('POST', '/api/recipes/confirm', server: $this->authenticated, content: json_encode([
            'operationKey' => 'legacy-v1-1',
            'recipeName' => $recipe['recipeName'],
            'savedRecipeId' => $id,
            'stockConsumptionProposal' => $recipe['stockConsumptionProposal'],
        ], \JSON_THROW_ON_ERROR));
        self::assertResponseIsSuccessful((string) $this->client->getResponse()->getContent());

        $this->entityManager->clear();
        self::assertSame(2.0, $this->remaining($eggs));
        self::assertSame(700.0, $this->remaining($potatoes));

        $stored = $this->entityManager->find(SavedRecipe::class, $saved->getId());
        self::assertNotNull($stored);
        self::assertSame($recipe, $stored->getRecipe(), 'opening and cooking never rewrite a saved recipe');
        self::assertSame(1, $stored->getSchemaVersion());
    }

    public function testAnOldBlockStillImports(): void
    {
        $block = self::recipe('Riz sauté', ['Cuire le riz.', 'Faire sauter le tout.']);

        $recipes = $this->import($block)['recipes'];

        self::assertCount(1, $recipes);
        self::assertSame(['Cuire le riz.', 'Faire sauter le tout.'], $recipes[0]['recipe']['steps']);
        self::assertSame([], $recipes[0]['recipe']['stepDetails']);
        self::assertSame([], $recipes[0]['recipe']['spices']);
    }

    public function testAV2BlockImportsWithTheSpiceKeysTheHouseholdKnows(): void
    {
        $cumin = $this->stock('cumin', 40.0);
        $block = self::recipe('Carottes au cumin', [
            ['text' => 'Couper les carottes.', 'minutes' => 5, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
            ['text' => 'Les rôtir.', 'minutes' => 25, 'attention' => 'passive', 'after' => [1], 'equipment' => 'oven', 'ovenTemperature' => 200],
        ]);
        $block['spices'] = [
            ['label' => 'Cumin', 'key' => $cumin, 'amount' => 0.5, 'measure' => 'teaspoon', 'step' => 2, 'technique' => 'rub_or_marinate', 'how' => 'En frotter les carottes.'],
            ['label' => 'Safran', 'key' => 'safran-inconnu', 'amount' => 1, 'measure' => 'pinch', 'step' => 2, 'technique' => 'sprinkle_to_serve', 'how' => 'En parsemer au service.'],
        ];

        $recipes = $this->import($block)['recipes'];

        self::assertCount(1, $recipes);
        $recipe = $recipes[0]['recipe'];
        self::assertSame(['Couper les carottes.', 'Les rôtir.'], $recipe['steps']);
        self::assertCount(2, $recipe['stepDetails']);
        self::assertSame([$cumin, ''], array_column($recipe['spices'], 'key'));
    }

    /**
     * @param list<mixed> $steps
     *
     * @return array<string, mixed>
     */
    private static function recipe(string $name, array $steps): array
    {
        return [
            'recipeName' => $name,
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 30,
            'summary' => 'Simple.',
            'includesSideDish' => false,
            'utensils' => ['poêle'],
            'ingredientsFromInventory' => [],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => $steps,
            'stockConsumptionProposal' => [],
        ];
    }

    /**
     * @param array<string, mixed> $block
     *
     * @return array<string, mixed>
     */
    private function import(array $block): array
    {
        $text = "Voici la recette.\n\n```json\n".json_encode($block, \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_UNICODE)."\n```";
        $this->client->request('POST', '/api/recipes/import', server: $this->authenticated, content: json_encode([
            'text' => $text,
        ], \JSON_THROW_ON_ERROR));
        self::assertResponseIsSuccessful((string) $this->client->getResponse()->getContent());

        return $this->decoded();
    }

    /** @return array<string, mixed> */
    private function decoded(): array
    {
        /** @var array<string, mixed> $decoded */
        $decoded = json_decode((string) $this->client->getResponse()->getContent(), true, 512, \JSON_THROW_ON_ERROR);

        return $decoded;
    }

    /** @return array<string, mixed> */
    private static function fixture(string $name): array
    {
        /** @var array<string, mixed> $decoded */
        $decoded = json_decode((string) file_get_contents(self::FIXTURES.$name), true, 512, \JSON_THROW_ON_ERROR);

        return $decoded;
    }

    /** The variant's slug — the key a recipe carries. */
    private function stock(string $name, float $quantity, Unit $unit = Unit::Gram): string
    {
        $identity = VariantIdentity::of($name, $unit->family(), [], null);

        $variant = new HouseholdProductVariant($this->household, $name, $identity, $identity->slugBase());
        $this->entityManager->persist($variant);
        $this->entityManager->persist(new StockItem($this->household, $variant, $quantity, $unit, StorageLocation::Pantry));
        $this->entityManager->flush();

        return $variant->getSlug();
    }

    private function remaining(string $slug): float
    {
        $variant = $this->entityManager->getRepository(HouseholdProductVariant::class)->findOneBy(['household' => $this->household->getId(), 'slug' => $slug]);
        $item = $this->entityManager->getRepository(StockItem::class)->findOneBy(['variant' => $variant]);

        return (float) $item?->getRemainingQuantity();
    }
}
