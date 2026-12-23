<?php

declare(strict_types=1);

namespace App\Tests\Integration;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Entity\StockItem;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Exception\StockException;
use App\Repository\DinnerRepository;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorInterface;
use App\Service\Ai\Generator\RecipeGeneratorNotConfiguredException;
use App\Service\Ai\Generator\RecipeGeneratorUnavailableException;
use App\Service\Dinner\DinnerService;
use App\Service\HouseholdAccessKey;
use App\Service\Product\VariantIdentity;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/** Tonight's dinner: one model call a day, shared by every phone, and never an idea that cannot be cooked. */
class DinnerTest extends WebTestCase
{
    use RequiresDatabase;

    private KernelBrowser $client;
    private EntityManagerInterface $entityManager;
    private Household $household;
    private Member $member;
    /** @var array<string, string> */
    private array $authenticated;
    private int $modelCalls = 0;
    /** @var \Closure(): string */
    private \Closure $answer;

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
        $this->entityManager->persist($this->household);
        $this->member = new Member($this->household, 'Léa');
        $this->entityManager->persist($this->member);
        $this->entityManager->flush();

        $this->authenticated = [
            'HTTP_X_HOUSEHOLD' => (string) $this->household->getId(),
            'HTTP_X_HOUSEHOLD_KEY' => $accessKey,
            'HTTP_X_MEMBER' => (string) $this->member->getId(),
            'CONTENT_TYPE' => 'application/json',
        ];
    }

    protected function tearDown(): void
    {
        if (isset($this->entityManager) && $this->entityManager->isOpen()) {
            $this->entityManager->close();
        }

        parent::tearDown();
    }

    public function testItIsPreparedOnceAndServedToEveryPhone(): void
    {
        $spinach = $this->stock('Épinards');
        $this->answers($this->recipe('Poêlée', $spinach), $this->recipe('Velouté', $spinach));

        self::assertSame('none', $this->read()['state']);

        $first = $this->prepare();
        self::assertSame('ready', $first['state']);
        self::assertSame(['Poêlée', 'Velouté'], $this->names($first));
        self::assertSame('ready', $first['ideas'][0]['recipe']['plan']['status']);

        $second = $this->prepare();
        self::assertSame($first['id'], $second['id']);
        self::assertSame($first['id'], $this->read()['id']);
        self::assertSame(1, $this->modelCalls);
    }

    public function testAPhoneThatComesDuringThePreparationDoesNotCallTheModel(): void
    {
        $spinach = $this->stock('Épinards');
        $during = null;
        $this->answer = function () use ($spinach, &$during): string {
            // The other phone, while the model is still thinking.
            $during = [
                static::getContainer()->get(DinnerService::class)->view($this->household)->state->value,
                static::getContainer()->get(DinnerRepository::class)->claim($this->household, null),
            ];

            return $this->encoded($this->recipe('Poêlée', $spinach));
        };

        self::assertSame('ready', $this->prepare()['state']);
        self::assertSame(['preparing', null], $during);
    }

    public function testTwoPhonesReplacingYesterdaysDinnerDoNotBothWin(): void
    {
        $spinach = $this->stock('Épinards');
        $this->answers($this->recipe('Poêlée', $spinach));
        $this->prepare();
        $this->age("date = date - 1");
        self::assertSame('none', $this->read()['state']);

        $dinners = static::getContainer()->get(DinnerRepository::class);
        $seen = $dinners->current($this->household);

        self::assertNotNull($dinners->claim($this->household, $seen));
        self::assertNull($dinners->claim($this->household, $seen));
    }

    public function testAnIdeaThatCanNoLongerBeCookedIsDropped(): void
    {
        $spinach = $this->stock('Épinards');
        $leek = $this->stock('Poireaux');
        $this->answers($this->recipe('Poêlée', $spinach), $this->recipe('Fondue', $leek));
        $this->prepare();

        $this->empty($spinach);
        $view = $this->read();
        self::assertSame(['Fondue'], $this->names($view));
        self::assertSame(1, $view['ideas'][0]['index'], 'The index names the recipe: it must not shift.');

        $this->empty($leek);
        self::assertSame('none', $this->read()['state']);
    }

    public function testAnExclusionAddedSinceDropsTheIdea(): void
    {
        $spinach = $this->stock('Épinards');
        $peanut = $this->stock('Cacahuètes');
        $this->answers($this->recipe('Nouilles aux cacahuètes', $peanut), $this->recipe('Poêlée', $spinach));
        $this->prepare();

        $this->send('PATCH', '/api/households/'.$this->household->getId(), [
            'dietaryExclusions' => [['label' => 'arachide', 'severity' => 'allergy']],
        ]);

        self::assertNotContains('Nouilles aux cacahuètes', $this->names($this->read()));
    }

    public function testAnOutageIsRememberedAndCanBeRetried(): void
    {
        $spinach = $this->stock('Épinards');
        $this->answer = static fn (): string => throw new RecipeGeneratorUnavailableException('Gemini 503');

        $this->request('POST', '/api/dinner', $this->authenticated);
        self::assertResponseStatusCodeSame(503);

        $view = $this->read();
        self::assertSame('failed', $view['state']);
        self::assertNull($view['failure'], 'A technical reason is not for the table.');

        $this->answers($this->recipe('Poêlée', $spinach));
        self::assertSame('ready', $this->prepare()['state']);
    }

    public function testAServerToSetUpIsNotExplainedToTheFamily(): void
    {
        $this->stock('Épinards');
        $this->answer = static fn (): string => throw new RecipeGeneratorNotConfiguredException('GEMINI_API_KEY');

        $this->request('POST', '/api/dinner', $this->authenticated);

        self::assertSame(['failed', null], [$this->read()['state'], $this->read()['failure']]);
    }

    public function testIdeasAllSetAsideAreExplained(): void
    {
        $this->stock('Épinards');
        $this->answer = static fn (): string => throw new StockException('Toutes écartées (arachide).');

        $this->request('POST', '/api/dinner', $this->authenticated);

        self::assertSame('Toutes écartées (arachide).', $this->read()['failure']);
    }

    public function testIdeasThatAskForMoreThanTheStockAreAFailureNotASilence(): void
    {
        $spinach = $this->stock('Épinards');
        $greedy = $this->recipe('Festin', $spinach);
        $greedy['stockConsumptionProposal'][0]['quantity'] = 40;
        $this->answers($greedy);

        $view = $this->prepare();
        self::assertSame('failed', $view['state']);
        self::assertNotNull($view['failure']);
    }

    public function testAnAbandonedPreparationDoesNotBlockTheEvening(): void
    {
        $spinach = $this->stock('Épinards');
        static::getContainer()->get(DinnerRepository::class)->claim($this->household, null);
        self::assertSame('preparing', $this->read()['state']);

        $this->age("started_at = started_at - INTERVAL '4 minutes'");
        self::assertSame('none', $this->read()['state']);

        $this->answers($this->recipe('Poêlée', $spinach));
        self::assertSame('ready', $this->prepare()['state']);
    }

    public function testOnceDinnerIsEatenNothingElseIsPrepared(): void
    {
        $spinach = $this->stock('Épinards');
        $recipe = $this->recipe('Poêlée', $spinach);
        $this->answers($recipe);
        $view = $this->prepare();

        $confirm = fn (bool $dinner): array => $this->send('POST', '/api/recipes/confirm', [
            'operationKey' => sprintf('dinner-%s-%d%s', $view['id'], 0, $dinner ? '' : 'x'),
            'recipeName' => 'Poêlée',
            'recipe' => $recipe,
            'stockConsumptionProposal' => $recipe['stockConsumptionProposal'],
            'dinner' => $dinner,
        ]);

        $confirm(false);
        self::assertSame('ready', $this->read()['state'], 'A lunch is not the dinner.');

        $confirm(true);
        $after = $this->read();
        self::assertSame(['cooked', 'Poêlée'], [$after['state'], $after['cookedName']]);

        self::assertSame('cooked', $this->prepare()['state']);
        self::assertSame(1, $this->modelCalls);
    }

    public function testAnotherHouseholdSeesNothingOfIt(): void
    {
        $spinach = $this->stock('Épinards');
        $this->answers($this->recipe('Poêlée', $spinach));
        $this->prepare();

        $this->request('GET', '/api/dinner', ['HTTP_X_HOUSEHOLD_KEY' => 'AAAA-BBBB'] + $this->authenticated);
        self::assertGreaterThanOrEqual(400, $this->client->getResponse()->getStatusCode());
        self::assertStringNotContainsString('Poêlée', (string) $this->client->getResponse()->getContent());
    }

    /**
     * Each request comes from another phone: a new kernel, as in production, where
     * nothing survives a request.
     *
     * @param array<string, string> $server
     */
    private function request(string $method, string $path, array $server, string $content = '{}'): void
    {
        self::ensureKernelShutdown();
        $this->client = static::createClient();

        $generator = $this->createMock(RecipeGeneratorInterface::class);
        $generator->method('label')->willReturn('Replay');
        $generator->method('generate')->willReturnCallback(function (): string {
            ++$this->modelCalls;

            return ($this->answer)();
        });
        $factory = $this->createMock(RecipeGeneratorFactory::class);
        $factory->method('create')->willReturn($generator);
        static::getContainer()->set(RecipeGeneratorFactory::class, $factory);

        $this->client->request($method, $path, server: $server, content: $content);
        $this->refresh();
    }

    private function refresh(): void
    {
        $this->entityManager = static::getContainer()->get(EntityManagerInterface::class);
        $this->household = $this->entityManager->find(Household::class, $this->household->getId());
    }

    /** @return array<string, mixed> */
    private function read(): array
    {
        return $this->send('GET', '/api/dinner');
    }

    /** @return array<string, mixed> */
    private function prepare(): array
    {
        return $this->send('POST', '/api/dinner', ['people' => 2]);
    }

    /**
     * @param array<string, mixed> $body
     *
     * @return array<string, mixed>
     */
    private function send(string $method, string $path, array $body = []): array
    {
        $this->request($method, $path, $this->authenticated, json_encode((object) $body, \JSON_THROW_ON_ERROR));
        $content = (string) $this->client->getResponse()->getContent();
        self::assertTrue($this->client->getResponse()->isSuccessful(), $content);

        return json_decode($content, true, 512, \JSON_THROW_ON_ERROR);
    }

    /**
     * @param array<string, mixed> $view
     *
     * @return list<string>
     */
    private function names(array $view): array
    {
        return array_map(static fn (array $idea): string => $idea['recipe']['recipeName'], $view['ideas']);
    }

    /** @param array<string, mixed> ...$recipes */
    private function answers(array ...$recipes): void
    {
        $this->answer = fn (): string => $this->encoded(...$recipes);
    }

    /** @param array<string, mixed> ...$recipes */
    private function encoded(array ...$recipes): string
    {
        return json_encode(['recipes' => array_values($recipes)], \JSON_THROW_ON_ERROR);
    }

    /** @return array<string, mixed> */
    private function recipe(string $name, string $key): array
    {
        $food = ['key' => $key, 'label' => $key, 'quantity' => 1, 'unit' => 'piece'];

        return [
            'recipeName' => $name,
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 20,
            'summary' => 'Test.',
            'foodGroups' => [],
            'includesSideDish' => false,
            'ingredientsFromInventory' => [$food + ['essential' => true, 'assumedCut' => 'none']],
            'missingIngredients' => [],
            'substitutions' => [],
            'utensils' => ['poêle'],
            'steps' => ['Cuire.'],
            'stockConsumptionProposal' => [$food],
        ];
    }

    private function stock(string $name): string
    {
        $identity = VariantIdentity::of(
            trim(preg_replace('/[^a-z0-9]+/', '-', mb_strtolower($name)) ?? $name, '-'),
            Unit::Piece->family(),
            [],
            null,
        );

        $variant = new HouseholdProductVariant($this->household, $name, $identity, $identity->slugBase());
        $this->entityManager->persist($variant);
        $this->entityManager->persist(new StockItem($this->household, $variant, 4, Unit::Piece, StorageLocation::Fridge));
        $this->entityManager->flush();

        return $variant->getSlug();
    }

    private function empty(string $slug): void
    {
        $this->entityManager->getConnection()->executeStatement(
            'UPDATE stock_item SET remaining_quantity = 0 WHERE variant_id IN (SELECT id FROM household_product_variant WHERE slug = :slug)',
            ['slug' => $slug],
        );
        $this->entityManager->clear();
        $this->refresh();
    }

    private function age(string $set): void
    {
        $this->entityManager->getConnection()->executeStatement('UPDATE dinner SET '.$set);
    }
}
