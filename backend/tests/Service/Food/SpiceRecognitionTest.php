<?php

declare(strict_types=1);

namespace App\Tests\Service\Food;

use App\Entity\Household;
use App\Entity\HouseholdProductVariant;
use App\Entity\Member;
use App\Entity\StockItem;
use App\Entity\StockMovement;
use App\Enum\Allergen;
use App\Enum\MovementType;
use App\Enum\StorageLocation;
use App\Enum\Unit;
use App\Http\ApiPresenter;
use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Freshness\ShelfLifeEstimator;
use App\Service\Product\VariantIdentity;
use App\Service\Stock\StockService;
use App\Service\TextNormalizer;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Les épices du stock : reconnues sur le libellé, gérées par niveau, réajustées
 * d'un geste, et leurs mélanges couverts par les exclusions.
 *
 * Sans base : la reconnaissance, les niveaux, le réajustement par le service et
 * la représentation d'un lot. Les routes HTTP sont prouvées par
 * `App\Tests\Integration\SpiceLevelApiTest`.
 */
class SpiceRecognitionTest extends TestCase
{
    private const RECOGNIZER = 'App\\Service\\Food\\SpiceRecognizer';
    private const LEVEL = 'App\\Enum\\SpiceLevel';

    private Household $household;
    private Member $member;

    protected function setUp(): void
    {
        $this->household = new Household('Foyer de test');
        $this->member = new Member($this->household, 'Test');
    }

    // --- Reconnaissance -------------------------------------------------------

    /** @return iterable<string, array{string}> */
    public static function spiceLabels(): iterable
    {
        foreach ([
            'Cumin moulu', 'cumin en poudre', 'Graines de cumin', 'Paprika fumé', 'Curcuma',
            'Cannelle en bâton', 'Piment d\'Espelette', 'Herbes de Provence', 'Thym séché',
            'Persil séché', 'Graines de coriandre', 'Ras el hanout', 'Curry',
            'Poivre noir en grains', 'Noix de muscade',
        ] as $label) {
            yield $label => [$label];
        }
    }

    #[DataProvider('spiceLabels')]
    public function testASpiceIsRecognizedWhateverTheShapeOfItsLabel(string $label): void
    {
        $entry = $this->recognize($label);

        self::assertNotNull($entry, sprintf('« %s » doit être reconnu comme une épice.', $label));
        $id = self::field($entry, 'id');
        self::assertIsString($id, sprintf('L\'entrée de « %s » doit porter un `id`.', $label));
        self::assertNotSame('', $id);
        self::assertContains(
            self::field($entry, 'kind'),
            ['spice', 'herb', 'blend'],
            sprintf('La sorte de « %s » doit être spice, herb ou blend.', $label),
        );
    }

    public function testTwoWordingsOfTheSameGroundSpiceGiveTheSameEntry(): void
    {
        $ground = $this->recognize('Cumin moulu');
        $powder = $this->recognize('cumin en poudre');

        self::assertNotNull($ground, '« Cumin moulu » doit être reconnu.');
        self::assertNotNull($powder, '« cumin en poudre » doit être reconnu.');
        self::assertSame(self::field($ground, 'id'), self::field($powder, 'id'));
    }

    /** @return iterable<string, array{string}> */
    public static function notSpiceLabels(): iterable
    {
        foreach ([
            'Poivron rouge', 'Persil', 'Persil frais', 'Coriandre', 'Sel fin', 'Piment',
            'Moutarde de Dijon', 'Curry de poulet', 'Pain d\'épices',
        ] as $label) {
            yield $label => [$label];
        }
    }

    #[DataProvider('notSpiceLabels')]
    public function testAFoodThatIsNotASpiceIsNotRecognized(string $label): void
    {
        self::assertNull($this->recognize($label), sprintf('« %s » n\'est pas une épice.', $label));
    }

    // --- Niveaux --------------------------------------------------------------

    /** @return iterable<string, array{float, string}> */
    public static function ratios(): iterable
    {
        yield '1' => [1.0, 'full'];
        yield '0.875' => [0.875, 'full'];
        yield '0.874' => [0.874, 'three_quarters'];
        yield '0.625' => [0.625, 'three_quarters'];
        yield '0.624' => [0.624, 'half'];
        yield '0.375' => [0.375, 'half'];
        yield '0.374' => [0.374, 'quarter'];
        yield '0.175' => [0.175, 'quarter'];
        yield '0.174' => [0.174, 'almost_empty'];
        yield '0.001' => [0.001, 'almost_empty'];
        yield '0' => [0.0, 'empty'];
    }

    #[DataProvider('ratios')]
    public function testALevelIsDerivedFromARatio(float $ratio, string $expected): void
    {
        self::requireClass(self::LEVEL);

        self::assertSame($expected, self::scalar(self::level()::fromRatio($ratio)));
    }

    /** @return iterable<string, array{string, string}> */
    public static function labels(): iterable
    {
        yield 'full' => ['full', 'Plein'];
        yield 'three_quarters' => ['three_quarters', 'Trois quarts'];
        yield 'half' => ['half', 'Moitié'];
        yield 'quarter' => ['quarter', 'Un quart'];
        yield 'almost_empty' => ['almost_empty', 'Presque vide'];
        yield 'empty' => ['empty', 'Vide'];
    }

    #[DataProvider('labels')]
    public function testEachLevelHasItsFrenchLabel(string $value, string $label): void
    {
        self::requireClass(self::LEVEL);

        self::assertSame($label, self::level()::from($value)->label());
    }

    // --- Réajuster d'un geste -------------------------------------------------

    /** @return iterable<string, array{string, float, string}> */
    public static function adjustableLevels(): iterable
    {
        yield 'full' => ['full', 1.0, 'Plein'];
        yield 'three_quarters' => ['three_quarters', 0.75, 'Trois quarts'];
        yield 'half' => ['half', 0.5, 'Moitié'];
        yield 'quarter' => ['quarter', 0.25, 'Un quart'];
        yield 'almost_empty' => ['almost_empty', 0.1, 'Presque vide'];
    }

    /** Le ratio porte sur la quantité INITIALE du pot, pas sur ce qu'il en reste. */
    #[DataProvider('adjustableLevels')]
    public function testASpiceLevelSetsTheRemainderFromTheInitialQuantity(string $level, float $ratio, string $label): void
    {
        self::requireClass(self::LEVEL);
        $item = $this->item('Cumin moulu', 40, Unit::Gram);
        $item->setRemainingQuantity(12);
        [$service, $persisted] = $this->stockService();

        $this->applySpiceLevel($service, $item, $level);

        self::assertEqualsWithDelta(40 * $ratio, $item->getRemainingQuantity(), 0.001);
        self::assertTrue($item->isQuantityEstimated(), 'Un niveau est une estimation.');

        $movements = self::movements($persisted);
        self::assertCount(1, $movements, 'Exactement un mouvement par réajustement.');
        self::assertSame(MovementType::Correction, $movements[0]->getType());
        self::assertEqualsWithDelta(40 * $ratio - 12, $movements[0]->getQuantity(), 0.001, 'Le mouvement porte le delta signé.');
        self::assertSame('Niveau : '.$label, $movements[0]->getReason());
    }

    public function testASpiceLevelWorksOnAPotCountedInPieces(): void
    {
        self::requireClass(self::LEVEL);
        $item = $this->item('Cannelle en bâton', 1, Unit::Piece);
        [$service, $persisted] = $this->stockService();

        $this->applySpiceLevel($service, $item, 'half');

        self::assertEqualsWithDelta(0.5, $item->getRemainingQuantity(), 0.001);
        self::assertCount(1, self::movements($persisted));
        self::assertEqualsWithDelta(-0.5, self::movements($persisted)[0]->getQuantity(), 0.001);
    }

    public function testASpiceLevelThatChangesNothingWritesNoMovement(): void
    {
        self::requireClass(self::LEVEL);
        $item = $this->item('Cumin moulu', 40, Unit::Gram);
        [$service, $persisted] = $this->stockService();

        $this->applySpiceLevel($service, $item, 'full');

        self::assertEqualsWithDelta(40.0, $item->getRemainingQuantity(), 0.001);
        self::assertCount(0, self::movements($persisted), 'Aucun mouvement quand le reste ne change pas.');
    }

    // --- Représentation d'un lot ----------------------------------------------

    /** @return iterable<string, array{string, float, float, Unit, string, string}> */
    public static function presentedLevels(): iterable
    {
        yield 'grammes, moitie' => ['Cumin moulu', 40, 20, Unit::Gram, 'half', 'Moitié'];
        yield 'millilitres, plein' => ['Paprika fumé', 50, 45, Unit::Milliliter, 'full', 'Plein'];
        yield 'pieces, presque vide' => ['Cannelle en bâton', 1, 0.1, Unit::Piece, 'almost_empty', 'Presque vide'];
        yield 'quantite initiale nulle' => ['Curcuma', 0, 0, Unit::Gram, 'empty', 'Vide'];
    }

    /** Le ratio d'un lot est reste / initial, quelle que soit l'unité, et 0 si l'initial est nul. */
    #[DataProvider('presentedLevels')]
    public function testAStockItemOfASpiceCarriesItsLevel(string $label, float $initial, float $remaining, Unit $unit, string $level, string $levelLabel): void
    {
        $recognized = $this->recognize($label);
        self::assertNotNull($recognized, sprintf('« %s » doit être reconnu comme une épice.', $label));

        $item = $this->item($label, $initial, $unit);
        $item->setRemainingQuantity($remaining);

        $payload = $this->presenter()->stockItem($item);

        self::assertArrayHasKey('spice', $payload, 'La représentation d\'un lot doit porter la clé `spice`.');
        self::assertIsArray($payload['spice'], sprintf('« %s » est une épice : `spice` ne peut pas être nul.', $label));
        self::assertSame(self::field($recognized, 'id'), self::scalar($payload['spice']['id'] ?? null));
        self::assertSame(self::field($recognized, 'kind'), self::scalar($payload['spice']['kind'] ?? null));
        self::assertSame($level, self::scalar($payload['spice']['level'] ?? null));
        self::assertSame($levelLabel, $payload['spice']['levelLabel'] ?? null);
    }

    public function testAStockItemThatIsNotASpiceCarriesANullSpice(): void
    {
        $payload = $this->presenter()->stockItem($this->item('Riz basmati', 1000, Unit::Gram));

        self::assertArrayHasKey('spice', $payload, 'La représentation d\'un lot doit porter la clé `spice`.');
        self::assertNull($payload['spice']);
    }

    // --- Exclusions : les mélanges --------------------------------------------

    /** @return iterable<string, array{Allergen, string}> */
    public static function blendsCaughtByAnExclusion(): iterable
    {
        yield 'moutarde / curry' => [Allergen::Mustard, 'Saupoudrer de curry et mélanger.'];
        yield 'moutarde / colombo' => [Allergen::Mustard, 'Ajouter deux cuillères de colombo.'];
        yield 'moutarde / panch phoron' => [Allergen::Mustard, 'Faire crépiter le panch phoron dans l\'huile.'];
        yield 'moutarde / graines de moutarde' => [Allergen::Mustard, 'Ajouter les graines de moutarde.'];
        yield 'celeri / sel de celeri' => [Allergen::Celery, 'Assaisonner au sel de céleri.'];
        yield 'celeri / graines de celeri' => [Allergen::Celery, 'Ajouter une pincée de graines de céleri.'];
        yield 'sesame / za\'atar' => [Allergen::Sesame, 'Parsemer de za\'atar.'];
        yield 'sesame / zaatar' => [Allergen::Sesame, 'Parsemer de zaatar.'];
        yield 'sesame / dukkah' => [Allergen::Sesame, 'Rouler les œufs dans le dukkah.'];
        yield 'sesame / gomasio' => [Allergen::Sesame, 'Servir avec du gomasio.'];
    }

    #[DataProvider('blendsCaughtByAnExclusion')]
    public function testABlendIsCaughtByTheExclusionOfItsIngredient(Allergen $allergen, string $text): void
    {
        self::assertNotNull(
            $this->guard($allergen->label())->inspect($text, 'étape'),
            sprintf('Un foyer qui exclut « %s » doit voir rejeté « %s ».', $allergen->label(), $text),
        );
    }

    public function testCurryLeavesAreNotMustard(): void
    {
        self::assertNull($this->guard(Allergen::Mustard->label())->inspect('Ajouter quelques feuilles de curry.', 'étape'));
    }

    public function testTurmericIsNotMustard(): void
    {
        self::assertNull($this->guard(Allergen::Mustard->label())->inspect('Ajouter une pincée de curcuma.', 'étape'));
    }

    public function testNutmegIsNotATreeNut(): void
    {
        self::assertNull($this->guard(Allergen::TreeNut->label())->inspect('Râper un peu de noix de muscade.', 'étape'));
    }

    public function testPepperIsNotBellPepper(): void
    {
        self::assertNull($this->guard('poivron')->inspect('Ajouter du poivre noir.', 'étape'));
    }

    // --- Témoins positifs de l'outillage de ce test ---------------------------

    /** Le constructeur automatique sait bâtir des services qui existent déjà. */
    public function testTheBuilderBuildsExistingServices(): void
    {
        self::assertInstanceOf(ApiPresenter::class, $this->build(ApiPresenter::class));
        self::assertInstanceOf(ShelfLifeEstimator::class, $this->build(ShelfLifeEstimator::class));
        self::assertIsArray($this->presenter()->stockItem($this->item('Riz basmati', 1000, Unit::Gram)));
    }

    /** La lecture d'un champ marche sur un tableau, un objet à accesseur et une énumération. */
    public function testTheFieldReaderReadsExistingShapes(): void
    {
        self::assertSame('x', self::field(['id' => 'x'], 'id'));
        self::assertSame('Foyer de test', self::field($this->household, 'name'));
        self::assertSame('correction', self::scalar(MovementType::Correction));
        self::assertSame('Test', self::field((object) ['firstName' => 'Test'], 'firstName'));
    }

    // --- Outillage -------------------------------------------------------------

    private static function requireClass(string $class): void
    {
        self::assertTrue(class_exists($class) || enum_exists($class), sprintf('%s n\'existe pas encore.', $class));
    }

    /** @return class-string */
    private static function level(): string
    {
        self::requireClass(self::LEVEL);

        return self::LEVEL;
    }

    private function recognize(string $label): mixed
    {
        self::requireClass(self::RECOGNIZER);
        self::assertTrue(method_exists(self::RECOGNIZER, 'recognize'), self::RECOGNIZER.'::recognize() n\'existe pas encore.');

        $method = new \ReflectionMethod(self::RECOGNIZER, 'recognize');

        return $method->isStatic()
            ? $method->invoke(null, $label)
            : $method->invoke($this->build(self::RECOGNIZER), $label);
    }

    private function applySpiceLevel(StockService $service, StockItem $item, string $level): void
    {
        self::assertTrue(method_exists($service, 'applySpiceLevel'), 'StockService::applySpiceLevel() n\'existe pas encore.');

        $service->applySpiceLevel($item, self::level()::from($level), $this->member);
    }

    /**
     * Un StockService dont le gestionnaire d'entités retient ce qui est persisté.
     *
     * @return array{StockService, \ArrayObject<int, object>}
     */
    private function stockService(): array
    {
        $persisted = new \ArrayObject();
        $entityManager = $this->createMock(EntityManagerInterface::class);
        $entityManager->method('persist')->willReturnCallback(static function (object $entity) use ($persisted): void {
            $persisted[] = $entity;
        });

        $service = $this->build(StockService::class, [EntityManagerInterface::class => $entityManager]);
        self::assertInstanceOf(StockService::class, $service);

        return [$service, $persisted];
    }

    /**
     * @param \ArrayObject<int, object> $persisted
     *
     * @return list<StockMovement>
     */
    private static function movements(\ArrayObject $persisted): array
    {
        return array_values(array_filter(
            $persisted->getArrayCopy(),
            static fn (object $entity): bool => $entity instanceof StockMovement,
        ));
    }

    private function presenter(): ApiPresenter
    {
        $presenter = $this->build(ApiPresenter::class);
        self::assertInstanceOf(ApiPresenter::class, $presenter);

        return $presenter;
    }

    private function guard(string ...$exclusions): DietaryGuard
    {
        return new DietaryGuard(new TextNormalizer(), array_values($exclusions));
    }

    private function item(string $label, float $quantity, Unit $unit): StockItem
    {
        $slug = trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower((new TextNormalizer())->toAscii($label))), '-');
        $identity = VariantIdentity::of($slug, $unit->family(), []);
        $variant = new HouseholdProductVariant($this->household, $label, $identity, $slug);

        return new StockItem($this->household, $variant, $quantity, $unit, StorageLocation::Pantry);
    }

    /**
     * Bâtit un service par ses types de constructeur, sans conteneur : les
     * services du domaine se construisent sans base.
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

    /** Lit un champ d'une entrée, qu'elle soit un tableau ou un objet. */
    private static function field(mixed $entry, string $name): mixed
    {
        if (\is_array($entry)) {
            return self::scalar($entry[$name] ?? null);
        }

        if (\is_object($entry)) {
            foreach ([$name, 'get'.ucfirst($name)] as $method) {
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
}
