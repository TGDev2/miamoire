<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\StockItem;
use App\Entity\StockOperation;
use App\Enum\MovementType;
use App\Enum\SpiceLevel;
use App\Enum\StockOperationType;
use App\Enum\Unit;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorInterface;
use App\Service\Ai\RecipeRequest;
use App\Service\Ai\RecipeSuggestionService;

/**
 * The spice shelf of a real household, as one generation sends it: levels read
 * from the lots, last use from the recipe confirmations, excluded blends kept
 * off by the household's guard — and still a single call to the generator.
 */
class SpiceShelfPromptTest extends DatabaseTestCase
{
    private Household $household;

    private int $operations = 0;

    /** @var list<string> the messages the generator received */
    private array $sent = [];

    protected function setUp(): void
    {
        parent::setUp();

        $this->household = $this->makeHousehold();
        $this->entityManager->flush();
    }

    public function testTheRealPayloadCarriesTheShelfWithLevelAndLastUse(): void
    {
        $this->lot('Riz basmati', 1000.0, 1000.0);
        $cumin = $this->lot('Cumin moulu', 40.0, 20.0);
        $paprika = $this->lot('Paprika fumé', 40.0, 40.0);
        $this->consume($cumin, 9, recipe: true);
        $this->consume($paprika, 2, recipe: false);

        $payload = $this->generate();

        self::assertCount(1, $this->sent, 'One generation is one call to the model.');
        self::assertSame(['riz-basmati'], array_column($payload['inventory'], 'key'), 'The spices left the inventory.');

        $paprikaKey = $paprika->getVariant()->getSlug();
        $shelf = array_column($payload['spiceShelf'], null, 'key');
        self::assertSame(['cumin-moulu', $paprikaKey], array_keys($shelf));
        self::assertSame(['key' => 'cumin-moulu', 'ingredient' => 'Cumin moulu', 'level' => SpiceLevel::Half->label(), 'lastUsedDaysAgo' => 9], $shelf['cumin-moulu']);
        self::assertSame(SpiceLevel::Full->label(), $shelf[$paprikaKey]['level']);
        self::assertNull($shelf[$paprikaKey]['lastUsedDaysAgo'], 'A consumption by hand is not a recipe use.');
    }

    public function testExcludedBlendsStayOffTheShelf(): void
    {
        $this->household->setDietaryExclusions([
            ['label' => 'Moutarde', 'severity' => 'allergy'],
            ['label' => 'Sésame', 'severity' => 'allergy'],
        ]);
        $this->lot('Riz basmati', 1000.0, 1000.0);
        $this->lot('Cumin moulu', 40.0, 40.0);
        foreach (['Curry', 'Colombo', 'Panch phoron', 'Za\'atar', 'Gomasio'] as $blend) {
            $this->lot($blend, 40.0, 40.0);
        }

        $payload = $this->generate();

        self::assertSame(['cumin-moulu'], array_column($payload['spiceShelf'], 'key'));
        self::assertSame(['riz-basmati'], array_column($payload['inventory'], 'key'));
    }

    public function testAPantryOfSpicesOnlyIsNotAnEmptyInventory(): void
    {
        $this->lot('Cumin moulu', 40.0, 40.0);

        $payload = $this->generate();

        self::assertCount(1, $this->sent);
        self::assertSame([], $payload['inventory']);
        self::assertSame(['cumin-moulu'], array_column($payload['spiceShelf'], 'key'));
    }

    /** @return array<string, mixed> the decoded message of the one generation */
    private function generate(): array
    {
        $answer = json_encode(['recipes' => [[
            'recipeName' => 'Riz au cumin',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 20,
            'summary' => 'Test.',
            'foodGroups' => [],
            'includesSideDish' => false,
            'ingredientsFromInventory' => [],
            'missingIngredients' => [],
            'substitutions' => [],
            'utensils' => ['Casserole'],
            'steps' => [['text' => 'Cuire.', 'minutes' => 12, 'attention' => 'passive', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0]],
            'spices' => [['label' => 'Cumin moulu', 'key' => 'cumin-moulu', 'amount' => 0.5, 'measure' => 'teaspoon', 'step' => 1, 'technique' => 'simmer_in', 'how' => 'Le verser dans l\'eau.']],
            'stockConsumptionProposal' => [],
        ]]], \JSON_THROW_ON_ERROR);

        $generator = $this->createMock(RecipeGeneratorInterface::class);
        $generator->method('label')->willReturn('Replay');
        $generator->method('generate')->willReturnCallback(function (string $system, string $user) use ($answer): string {
            $this->sent[] = $user;

            return $answer;
        });
        $factory = $this->createMock(RecipeGeneratorFactory::class);
        $factory->method('create')->willReturn($generator);
        static::getContainer()->set(RecipeGeneratorFactory::class, $factory);

        $this->entityManager->flush();

        /** @var RecipeSuggestionService $recipes */
        $recipes = static::getContainer()->get(RecipeSuggestionService::class);
        $recipes->suggest($this->household, new RecipeRequest());

        self::assertNotEmpty($this->sent);
        $payload = json_decode($this->sent[0], true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);

        return $payload;
    }

    private function lot(string $name, float $initial, float $remaining): StockItem
    {
        $variant = $this->makeVariant($this->household, $name, Unit::Gram);
        $lot = $this->makeLot($this->household, $variant, $initial, Unit::Gram);
        $lot->setRemainingQuantity($remaining);
        $this->entityManager->flush();

        return $lot;
    }

    private function consume(StockItem $lot, int $daysAgo, bool $recipe): void
    {
        $operation = null;
        if ($recipe) {
            $operation = new StockOperation($this->household, sprintf('recipe-%d', ++$this->operations), StockOperationType::RecipeConfirmation, 'hash');
            $this->entityManager->persist($operation);
        }

        $movement = $this->makeMovement($lot, MovementType::Consumption, $operation);
        $this->entityManager->flush();

        $this->entityManager->getConnection()->executeStatement(
            'UPDATE stock_movement SET created_at = ? WHERE id = ?',
            [(new \DateTimeImmutable(sprintf('-%d days', $daysAgo)))->format('Y-m-d H:i:s'), $movement->getId()->toRfc4122()],
        );
    }
}
