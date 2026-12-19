<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\StockItem;
use App\Enum\RecipePlanStatus;
use App\Enum\SpiceLevel;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Repository\HouseholdProductVariantRepository;
use App\Repository\StockItemRepository;
use App\Service\Ai\RecipeConfirmationService;
use App\Service\Ai\RecipePlan;
use App\Service\Ai\RecipePlanService;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\ConsumptionLine;
use App\Service\Stock\FefoAllocation;
use App\Service\Stock\FefoAllocator;
use App\Service\Stock\FefoPlan;
use App\Service\TextNormalizer;
use App\Service\UnitConverter;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Les doses d'épices d'une recette confirmée font baisser le stock, sans jamais
 * bloquer tant que le pot n'est pas vide.
 *
 * Sans base : la table des doses, le planificateur (plafonnement, pot vide,
 * lignes de proposition, dédoublonnage), la ligne de réponse d'une épice et la
 * règle du plan de préparation. La déduction réelle (mouvement, verrou, niveau
 * après coup) est prouvée par `App\Tests\Integration\SpiceConfirmationTest`.
 *
 * Formes attendues :
 *
 * - `SpiceDoseTable::toStockQuantity(float $amount, string $measure, Unit $unit): ?float`
 *   (`measure` ∈ `pinch`, `teaspoon`, `tablespoon`) ;
 * - `SpiceConsumptionPlanner::plan(array $spices, array $proposal, array $stock): array`
 *   - `$spices` : les entrées `spices` du document (forme servie, SPEC §4.2) ;
 *   - `$proposal` : la proposition consolidée, `list<ConsumptionLine>` ;
 *   - `$stock` : par clé résolue, `array{spice: bool, available: float, unit: Unit}`
 *     — la variante est-elle une épice, ce qui reste, et l'unité de ce reste ;
 *   - rend une liste de lignes à déduire, tableaux ou objets, portant `key`,
 *     `quantity`, `unit` (`Unit` ou sa valeur) et `capped` (plafonnée) ;
 * - `SpiceConsumptionPlanner::responseLine(HouseholdProductVariant $variant, FefoPlan $plan): array`
 *   — la ligne de réponse d'une épice, que `RecipeConfirmationService::describe()` utilise.
 *
 * Les deux méthodes du planificateur peuvent être statiques ou d'instance.
 */
class SpiceConsumptionTest extends TestCase
{
    private const DOSE_TABLE = 'App\\Service\\Stock\\SpiceDoseTable';
    private const PLANNER = 'App\\Service\\Stock\\SpiceConsumptionPlanner';

    private Household $household;

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
    }

    // --- Table des doses --------------------------------------------------------

    /** @return iterable<string, array{float, string, Unit, float}> */
    public static function doses(): iterable
    {
        yield 'pincée en grammes' => [1.0, 'pinch', Unit::Gram, 0.3];
        yield 'cuillère à café en grammes' => [1.0, 'teaspoon', Unit::Gram, 2.5];
        yield 'cuillère à soupe en grammes' => [1.0, 'tablespoon', Unit::Gram, 7.5];
        yield 'demi-cuillère à café en grammes' => [0.5, 'teaspoon', Unit::Gram, 1.25];
        yield 'deux cuillères à soupe en grammes' => [2.0, 'tablespoon', Unit::Gram, 15.0];
        yield 'pincée en millilitres' => [1.0, 'pinch', Unit::Milliliter, 0.3];
        yield 'cuillère à café en millilitres' => [1.0, 'teaspoon', Unit::Milliliter, 5.0];
        yield 'cuillère à soupe en millilitres' => [1.0, 'tablespoon', Unit::Milliliter, 15.0];
        yield 'cuillère à café en kilogrammes' => [1.0, 'teaspoon', Unit::Kilogram, 0.0025];
        yield 'cuillère à soupe en kilogrammes' => [2.0, 'tablespoon', Unit::Kilogram, 0.015];
        yield 'cuillère à café en centilitres' => [1.0, 'teaspoon', Unit::Centiliter, 0.5];
        yield 'cuillère à soupe en litres' => [1.0, 'tablespoon', Unit::Liter, 0.015];
        yield 'cuillère à soupe en pots' => [1.0, 'tablespoon', Unit::Piece, 7.5 / 40];
        yield 'cuillère à café en pots' => [1.0, 'teaspoon', Unit::Piece, 2.5 / 40];
        yield 'pincée en pots' => [1.0, 'pinch', Unit::Piece, 0.3 / 40];
    }

    #[DataProvider('doses')]
    public function testADoseBecomesAQuantityOfTheLot(float $amount, string $measure, Unit $unit, float $expected): void
    {
        $quantity = $this->toStockQuantity($amount, $measure, $unit);

        self::assertNotNull($quantity, sprintf('%s %s doit se convertir en %s.', $amount, $measure, $unit->value));
        self::assertEqualsWithDelta($expected, (float) $quantity, 0.00001);
    }

    public function testADoseDoesNotConvertIntoPortions(): void
    {
        foreach (['pinch', 'teaspoon', 'tablespoon'] as $measure) {
            self::assertNull(
                $this->toStockQuantity(1.0, $measure, Unit::Portion),
                sprintf('Une dose (%s) ne se compte pas en portions.', $measure),
            );
        }
    }

    // --- Planificateur : épices de la recette -----------------------------------

    /** L'exemple du contrat : il reste 1 g, la dose demande 2,5 g → 1 g, plafonné. */
    public function testASpiceWithLessThanTheDoseLeftIsRequestedForWhatRemains(): void
    {
        $lines = $this->plan(
            [$this->spice('cumin-moulu', 1.0, 'teaspoon')],
            [],
            ['cumin-moulu' => ['spice' => true, 'available' => 1.0, 'unit' => Unit::Gram]],
        );

        $line = $this->onlyLineFor($lines, 'cumin-moulu');
        self::assertEqualsWithDelta(1.0, $this->grams($line), 0.0001, 'La dose est plafonnée à ce qui reste.');
        self::assertTrue((bool) self::field($line, 'capped'), 'La ligne doit être marquée plafonnée.');
    }

    public function testASpiceWithEnoughLeftIsRequestedForItsWholeDose(): void
    {
        $lines = $this->plan(
            [$this->spice('cumin-moulu', 0.5, 'teaspoon')],
            [],
            ['cumin-moulu' => ['spice' => true, 'available' => 30.0, 'unit' => Unit::Gram]],
        );

        $line = $this->onlyLineFor($lines, 'cumin-moulu');
        self::assertEqualsWithDelta(1.25, $this->grams($line), 0.0001);
        self::assertFalse((bool) self::field($line, 'capped'), 'Une dose couverte n\'est pas plafonnée.');
    }

    /** Un pot vide, ou une épice dont il ne reste aucun lot : une ligne à 0, signalée. */
    public function testAnEmptyOrMissingSpiceGivesAFlaggedLineAtZero(): void
    {
        $lines = $this->plan(
            [$this->spice('cumin-moulu', 1.0, 'teaspoon'), $this->spice('paprika-fume', 1.0, 'pinch')],
            [],
            [
                'cumin-moulu' => ['spice' => true, 'available' => 0.0, 'unit' => Unit::Gram],
                'paprika-fume' => ['spice' => true, 'available' => 0.0, 'unit' => Unit::Gram],
            ],
        );

        foreach (['cumin-moulu', 'paprika-fume'] as $key) {
            $line = $this->onlyLineFor($lines, $key);
            self::assertEqualsWithDelta(0.0, $this->grams($line), 0.0001, sprintf('« %s » : rien à retirer.', $key));
            self::assertTrue((bool) self::field($line, 'capped'), sprintf('« %s » doit être signalée.', $key));
        }
    }

    // --- Planificateur : lignes de proposition ----------------------------------

    /** Une recette v1 (ou l'ancienne application) qui vise une épice : même règle. */
    public function testAProposalLineOnASpiceIsCappedToWhatRemains(): void
    {
        $lines = $this->plan(
            [],
            [new ConsumptionLine('paprika-fume', 'Paprika fumé', 5.0, Unit::Gram)],
            ['paprika-fume' => ['spice' => true, 'available' => 2.0, 'unit' => Unit::Gram]],
        );

        $line = $this->onlyLineFor($lines, 'paprika-fume');
        self::assertEqualsWithDelta(2.0, $this->grams($line), 0.0001, 'Une épice n\'est jamais un manque.');
        self::assertTrue((bool) self::field($line, 'capped'));
    }

    /** Une ligne qui n'est pas une épice reste un manque possible : elle garde sa quantité. */
    public function testAProposalLineOnAnOrdinaryFoodIsNeverCapped(): void
    {
        $lines = $this->plan(
            [],
            [new ConsumptionLine('riz', 'Riz', 900.0, Unit::Gram)],
            ['riz' => ['spice' => false, 'available' => 100.0, 'unit' => Unit::Gram]],
        );

        $line = $this->onlyLineFor($lines, 'riz');
        self::assertEqualsWithDelta(900.0, $this->grams($line), 0.0001, 'Le manque doit rester visible pour le tout ou rien.');
        self::assertFalse((bool) self::field($line, 'capped'));
    }

    // --- Planificateur : dédoublonnage ------------------------------------------

    public function testASpiceInBothListsIsDeductedOnceForTheDoseOfSpices(): void
    {
        $lines = $this->plan(
            [$this->spice('cumin-moulu', 1.0, 'teaspoon')],
            [
                new ConsumptionLine('cumin-moulu', 'Cumin moulu', 10.0, Unit::Gram),
                new ConsumptionLine('riz', 'Riz', 200.0, Unit::Gram),
            ],
            [
                'cumin-moulu' => ['spice' => true, 'available' => 40.0, 'unit' => Unit::Gram],
                'riz' => ['spice' => false, 'available' => 1000.0, 'unit' => Unit::Gram],
            ],
        );

        $line = $this->onlyLineFor($lines, 'cumin-moulu');
        self::assertEqualsWithDelta(2.5, $this->grams($line), 0.0001, 'Seule la dose de `spices` compte.');
        self::assertEqualsWithDelta(200.0, $this->grams($this->onlyLineFor($lines, 'riz')), 0.0001);
    }

    // --- Ligne de réponse d'une épice -------------------------------------------

    public function testASpiceResponseLineCarriesEveryKeyOfALineAndItsLevelAfter(): void
    {
        $variant = $this->variant('Cumin moulu', 'cumin-moulu', Unit::Gram);
        $lot = $this->lot($variant, 40.0, Unit::Gram);
        $lot->setQuantityIsEstimated(true);
        $lot->setExpirationDate(new \DateTimeImmutable('2027-06-30'));

        // Un plan qui n'a pas trouvé toute la dose : une épice n'en fait pas un manque.
        $plan = new FefoPlan(
            allocations: [new FefoAllocation($lot, 1.0, Unit::Gram)],
            requested: 2.5,
            allocated: 1.0,
            shortfall: 1.5,
            unit: Unit::Gram,
            variant: $variant,
        );

        $line = $this->responseLine($variant, $plan);

        foreach (['key', 'label', 'requested', 'applied', 'shortfall', 'unit', 'quantityWasEstimated', 'lots', 'spiceLevelAfter'] as $key) {
            self::assertArrayHasKey($key, $line, sprintf('Une ligne d\'épice doit porter `%s`.', $key));
        }

        self::assertSame($variant->getSlug(), $line['key']);
        self::assertSame($variant->getCulinaryLabel(), $line['label']);
        self::assertEqualsWithDelta(1.0, (float) $line['applied'], 0.0001);
        self::assertEqualsWithDelta(0.0, (float) $line['shortfall'], 0.0001, 'Le manque d\'une épice vaut toujours 0.');
        self::assertSame('g', $line['unit']);
        self::assertTrue($line['quantityWasEstimated'], 'La déduction tire sur un lot estimé.');

        self::assertIsArray($line['lots']);
        self::assertCount(1, $line['lots']);
        $first = $line['lots'][0];
        foreach (['stockItemId', 'quantity', 'unit', 'expirationDate', 'expirationIsEstimated'] as $key) {
            self::assertArrayHasKey($key, $first, sprintf('Un lot d\'une ligne d\'épice doit porter `%s`.', $key));
        }
        self::assertSame((string) $lot->getId(), $first['stockItemId']);
        self::assertEqualsWithDelta(1.0, (float) $first['quantity'], 0.0001);
        self::assertSame('g', $first['unit']);
        self::assertSame('2027-06-30', $first['expirationDate']);

        self::assertContains(
            $line['spiceLevelAfter'],
            array_map(static fn (SpiceLevel $level): string => $level->value, SpiceLevel::cases()),
            '`spiceLevelAfter` doit être une valeur de SpiceLevel.',
        );
        self::assertSame(SpiceLevel::Full->value, $line['spiceLevelAfter'], '1 g pris sur un pot de 40 g le laisse plein.');
    }

    public function testTheConfirmationUsesThePlannerAndItsResponseLine(): void
    {
        $source = self::sourceOf(RecipeConfirmationService::class);

        self::assertStringContainsString('SpiceConsumptionPlanner', $source, 'La confirmation doit passer par SpiceConsumptionPlanner.');
        self::assertStringContainsString('responseLine', $source, 'describe() doit construire les lignes d\'épice par responseLine().');
    }

    // --- Plan de préparation ----------------------------------------------------

    /** Une ligne de proposition qui dépasse le reste d'un pot entamé ne fait pas acheter. */
    public function testThePlanIsNotShoppingForASpiceThatIsNotEmpty(): void
    {
        $cumin = $this->variant('Cumin moulu', 'cumin-moulu', Unit::Gram);
        $pot = $this->lot($cumin, 40.0, Unit::Gram);
        $pot->setRemainingQuantity(1.0);

        $recipe = $this->recipe(
            proposal: [['key' => 'cumin-moulu', 'label' => 'Cumin moulu', 'quantity' => 5, 'unit' => 'g']],
            spices: [$this->spice('cumin-moulu', 2.0, 'tablespoon', 'Cumin moulu')],
        );

        $plan = $this->planRecipe(['cumin-moulu' => $cumin], [$pot], $recipe);

        self::assertSame(
            RecipePlanStatus::Ready,
            $plan->status,
            'Un pot qui n\'est pas vide ne met pas la recette en « à acheter » : '.($plan->reason ?? ''),
        );
    }

    /** Vide ou sans lot : signalée, sans changer le statut à elle seule. */
    public function testAnEmptyOrMissingSpiceIsFlaggedWithoutChangingTheStatus(): void
    {
        $cumin = $this->variant('Cumin moulu', 'cumin-moulu', Unit::Gram);
        $paprika = $this->variant('Paprika fumé', 'paprika-fume', Unit::Gram);
        $emptyPot = $this->lot($paprika, 40.0, Unit::Gram);
        $emptyPot->setRemainingQuantity(0.0);

        $recipe = $this->recipe(
            proposal: [['key' => 'paprika-fume', 'label' => 'Paprika fumé', 'quantity' => 2, 'unit' => 'g']],
            spices: [$this->spice('cumin-moulu', 1.0, 'teaspoon', 'Cumin moulu')],
        );

        $plan = $this->planRecipe(['cumin-moulu' => $cumin, 'paprika-fume' => $paprika], [$emptyPot], $recipe);

        self::assertSame(
            RecipePlanStatus::Ready,
            $plan->status,
            'Une épice vide ne change pas le statut à elle seule : '.($plan->reason ?? ''),
        );
        self::assertTrue(
            self::mentions($plan, 'cumin-moulu') || self::mentions($plan, 'Cumin moulu'),
            'Le cumin, absent du stock, doit être signalé par le plan.',
        );
        self::assertTrue(
            self::mentions($plan, 'paprika-fume') || self::mentions($plan, 'Paprika fumé'),
            'Le paprika, vide, doit être signalé par le plan.',
        );
    }

    /** Une épice ne change rien au manque d'un aliment ordinaire. */
    public function testAnOrdinaryShortageStillNeedsShopping(): void
    {
        $plan = $this->planRecipe(
            ['poulet' => $this->variant('Poulet', 'poulet', Unit::Gram)],
            [],
            $this->recipe(spices: [$this->spice('cumin-moulu', 1.0, 'teaspoon', 'Cumin moulu')]),
            withChicken: false,
        );

        self::assertSame(RecipePlanStatus::NeedsShopping, $plan->status);
    }

    // --- Témoins de l'outillage -------------------------------------------------

    /** Le plan se bâtit et se lit avec les doubles : une recette couverte est prête. */
    public function testThePlanBuilderWorksOnTodaysService(): void
    {
        $plan = $this->planRecipe(['poulet' => $this->variant('Poulet', 'poulet', Unit::Gram)], [], $this->recipe());

        self::assertSame(RecipePlanStatus::Ready, $plan->status);
    }

    /** Le détecteur de signalement trouve un manque ordinaire qu'un plan signale déjà. */
    public function testTheMentionDetectorFindsWhatAPlanAlreadyReports(): void
    {
        $riz = $this->variant('Riz', 'riz', Unit::Gram);
        $plan = $this->planRecipe(
            ['riz' => $riz],
            [$this->lot($riz, 10.0, Unit::Gram)],
            $this->recipe(proposal: [['key' => 'riz', 'label' => 'Riz', 'quantity' => 200, 'unit' => 'g']]),
        );

        self::assertTrue(self::mentions($plan, 'riz'));
        self::assertFalse(self::mentions($plan, 'cumin-moulu'));
    }

    /** Le constructeur bâtit les services de reconnaissance dont le planificateur peut dépendre. */
    public function testTheBuilderBuildsTheSpiceRecognizer(): void
    {
        $recognizer = $this->build(\App\Service\Food\SpiceRecognizer::class);
        self::assertInstanceOf(\App\Service\Food\SpiceRecognizer::class, $recognizer);
        self::assertNotNull($recognizer->recognize('Cumin moulu'));
        self::assertNotNull($recognizer->recognize('Paprika fumé'));
    }

    /** Le détecteur de source lit une classe qui existe déjà. */
    public function testTheSourceReaderReadsAnExistingClass(): void
    {
        self::assertTrue(str_contains(self::sourceOf(RecipeConfirmationService::class), 'ProposalConsolidator'));
    }

    /** La lecture d'un champ marche sur un tableau, un objet à propriété ou à accesseur. */
    public function testTheFieldReaderReadsExistingShapes(): void
    {
        self::assertSame('x', self::field(['key' => 'x'], 'key'));
        self::assertSame('g', self::field(new ConsumptionLine('riz', 'Riz', 1.0, Unit::Gram), 'unit'));
        self::assertSame('Foyer de test', self::field($this->household, 'name'));
        self::assertTrue(self::field(new FefoPlan([], 1.0, 1.0, 0.0, Unit::Gram), 'complete'));
    }

    // --- Outillage --------------------------------------------------------------

    private static function requireClass(string $class): void
    {
        self::assertTrue(class_exists($class), sprintf('%s n\'existe pas encore.', $class));
    }

    private function toStockQuantity(float $amount, string $measure, Unit $unit): ?float
    {
        $result = $this->call(self::DOSE_TABLE, 'toStockQuantity', [$amount, $measure, $unit]);

        return null === $result ? null : (float) $result;
    }

    /**
     * @param list<array<string, mixed>>                                         $spices
     * @param list<ConsumptionLine>                                              $proposal
     * @param array<string, array{spice: bool, available: float, unit: Unit}> $stock
     *
     * @return list<mixed>
     */
    private function plan(array $spices, array $proposal, array $stock): array
    {
        $lines = $this->call(self::PLANNER, 'plan', [$spices, $proposal, $stock]);
        self::assertIsIterable($lines, 'SpiceConsumptionPlanner::plan() doit rendre une liste de lignes.');

        return array_values(\is_array($lines) ? $lines : iterator_to_array($lines, false));
    }

    /** @return array<string, mixed> */
    private function responseLine(HouseholdProductVariant $variant, FefoPlan $plan): array
    {
        $line = $this->call(self::PLANNER, 'responseLine', [$variant, $plan]);
        self::assertIsArray($line, 'SpiceConsumptionPlanner::responseLine() doit rendre un tableau, comme une ligne d\'aujourd\'hui.');

        return $line;
    }

    /** @param list<mixed> $arguments */
    private function call(string $class, string $method, array $arguments): mixed
    {
        self::requireClass($class);
        self::assertTrue(method_exists($class, $method), sprintf('%s::%s() n\'existe pas encore.', $class, $method));

        $reflection = new \ReflectionMethod($class, $method);

        return $reflection->isStatic()
            ? $reflection->invokeArgs(null, $arguments)
            : $reflection->invokeArgs($this->build($class), $arguments);
    }

    /** @param list<mixed> $lines */
    private function onlyLineFor(array $lines, string $key): mixed
    {
        $matching = array_values(array_filter($lines, static fn (mixed $line): bool => $key === self::field($line, 'key')));
        self::assertCount(1, $matching, sprintf('Une seule ligne à déduire pour « %s ».', $key));

        return $matching[0];
    }

    /** La quantité d'une ligne, ramenée à l'unité de base de sa famille. */
    private function grams(mixed $line): float
    {
        $unit = Unit::tryFrom((string) self::field($line, 'unit'));
        self::assertNotNull($unit, 'Une ligne à déduire doit porter son unité.');

        return (float) self::field($line, 'quantity') * $unit->factorToBase();
    }

    /** @return array<string, mixed> */
    private function spice(string $key, float $amount, string $measure, string $label = 'Épice'): array
    {
        return [
            'label' => $label,
            'key' => $key,
            'amount' => $amount,
            'measure' => $measure,
            'step' => 1,
            'technique' => 'bloom_in_fat',
            'how' => 'Le faire chauffer 30 secondes dans l\'huile.',
        ];
    }

    /**
     * Une recette v2 normalisée : du poulet, et ce qu'on y ajoute.
     *
     * @param list<array<string, mixed>> $proposal
     * @param list<array<string, mixed>> $spices
     *
     * @return array<string, mixed>
     */
    private function recipe(array $proposal = [], array $spices = []): array
    {
        return [
            'schemaVersion' => 2,
            'recipeName' => 'Poulet aux épices',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 20,
            'summary' => 'Un plat simple.',
            'includesSideDish' => false,
            'ingredientsFromInventory' => [
                ['key' => 'poulet', 'label' => 'Poulet', 'quantity' => 300, 'unit' => 'g', 'essential' => true],
            ],
            'missingIngredients' => [],
            'substitutions' => [],
            'steps' => ['Faire dorer le poulet.'],
            'stepDetails' => [],
            'spices' => $spices,
            'stockConsumptionProposal' => [
                ['key' => 'poulet', 'label' => 'Poulet', 'quantity' => 300, 'unit' => 'g'],
                ...$proposal,
            ],
        ];
    }

    /**
     * @param array<string, HouseholdProductVariant> $variants par clé
     * @param list<StockItem>                        $lots     les lots des variantes autres que le poulet
     * @param array<string, mixed>                   $recipe
     */
    private function planRecipe(array $variants, array $lots, array $recipe, bool $withChicken = true): RecipePlan
    {
        $chicken = $variants['poulet'] ?? $this->variant('Poulet', 'poulet', Unit::Gram);
        $variants['poulet'] = $chicken;
        if ($withChicken) {
            $lots[] = $this->lot($chicken, 1000.0, Unit::Gram);
        }

        $repository = $this->createMock(HouseholdProductVariantRepository::class);
        $repository->method('findOneBySlug')->willReturnCallback(
            static fn (Household $household, string $slug): ?HouseholdProductVariant => $variants[$slug] ?? null,
        );

        // Comme la base : seuls les lots non vides de la variante demandée.
        $stockItems = $this->createMock(StockItemRepository::class);
        $stockItems->method('findAvailableByVariant')->willReturnCallback(
            static fn (HouseholdProductVariant $variant): array => array_values(array_filter(
                $lots,
                static fn (StockItem $lot): bool => $lot->getVariant() === $variant && $lot->getRemainingQuantity() > 0,
            )),
        );

        $service = $this->build(RecipePlanService::class, [
            HouseholdProductVariantRepository::class => $repository,
            StockItemRepository::class => $stockItems,
            FefoAllocator::class => new FefoAllocator($stockItems, new UnitConverter()),
        ]);
        self::assertInstanceOf(RecipePlanService::class, $service);

        return $service->plan(new DietaryGuard(new TextNormalizer(), []), [], $this->household, $recipe);
    }

    private function variant(string $name, string $key, Unit $unit): HouseholdProductVariant
    {
        $identity = VariantIdentity::of($key, $unit->family(), []);

        return new HouseholdProductVariant($this->household, $name, $identity, $key);
    }

    private function lot(HouseholdProductVariant $variant, float $quantity, Unit $unit): StockItem
    {
        return new StockItem($this->household, $variant, $quantity, $unit, StorageLocation::Pantry);
    }

    /**
     * Bâtit un service par ses types de constructeur, sans conteneur ; un
     * dépôt Doctrine non fourni devient un double vide.
     *
     * @param array<class-string, object> $overrides
     */
    private function build(string $class, array $overrides = []): object
    {
        if (isset($overrides[$class])) {
            return $overrides[$class];
        }

        $reflection = new \ReflectionClass($class);
        $constructor = $reflection->getConstructor();
        if (null === $constructor) {
            return $reflection->newInstance();
        }

        $arguments = [];
        foreach ($constructor->getParameters() as $parameter) {
            $type = $parameter->getType();
            $name = $type instanceof \ReflectionNamedType && !$type->isBuiltin() ? $type->getName() : null;

            if (null !== $name && isset($overrides[$name])) {
                $arguments[] = $overrides[$name];
            } elseif ($parameter->isDefaultValueAvailable()) {
                $arguments[] = $parameter->getDefaultValue();
            } elseif (null !== $name && str_starts_with($name, 'App\\Repository\\')) {
                $arguments[] = $this->createStub($name);
            } elseif (null !== $name && class_exists($name) && (new \ReflectionClass($name))->isInstantiable()) {
                $arguments[] = $this->build($name, $overrides);
            } elseif (null !== $name && (interface_exists($name) || class_exists($name))) {
                $arguments[] = $this->createStub($name);
            } elseif ($type?->allowsNull()) {
                $arguments[] = null;
            } else {
                self::fail(sprintf('Outillage : impossible de construire %s (paramètre $%s).', $class, $parameter->getName()));
            }
        }

        return $reflection->newInstanceArgs($arguments);
    }

    /** Lit un champ d'une ligne, qu'elle soit un tableau ou un objet. */
    private static function field(mixed $entry, string $name): mixed
    {
        if (\is_array($entry)) {
            return self::scalar($entry[$name] ?? null);
        }

        if (\is_object($entry)) {
            foreach ([$name, 'get'.ucfirst($name), 'is'.ucfirst($name)] as $method) {
                if (method_exists($entry, $method)) {
                    return self::scalar($entry->{$method}());
                }
            }

            if (isset($entry->{$name})) {
                return self::scalar($entry->{$name});
            }
        }

        return null;
    }

    private static function scalar(mixed $value): mixed
    {
        return $value instanceof \BackedEnum ? $value->value : $value;
    }

    /** Une valeur publique du plan (ligne, raison, avis…) nomme-t-elle cette clé ? */
    private static function mentions(mixed $value, string $needle, int $depth = 0): bool
    {
        if ($depth > 6) {
            return false;
        }

        if ($value instanceof \BackedEnum) {
            $value = $value->value;
        }

        if (\is_string($value)) {
            return str_contains(mb_strtolower($value), mb_strtolower($needle));
        }

        if ($value instanceof \DateTimeInterface) {
            return false;
        }

        if (\is_object($value)) {
            $value = get_object_vars($value);
        }

        if (\is_array($value)) {
            foreach ($value as $key => $item) {
                if ((\is_string($key) && str_contains(mb_strtolower($key), mb_strtolower($needle)))
                    || self::mentions($item, $needle, $depth + 1)) {
                    return true;
                }
            }
        }

        return false;
    }

    private static function sourceOf(string $class): string
    {
        $file = (new \ReflectionClass($class))->getFileName();
        self::assertIsString($file);

        return (string) file_get_contents($file);
    }
}
