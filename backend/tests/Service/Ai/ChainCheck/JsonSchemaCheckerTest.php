<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\ChainCheck;

use App\Service\Ai\ChainCheck\JsonSchemaChecker;
use App\Service\Ai\RecipeSchema;
use App\Service\GroceryReturn\ReceiptSchema;
use PHPUnit\Framework\TestCase;

/**
 * Le contrôle de conformité d'une réponse au schéma JSON de sa tâche, sans
 * dépendance : seuls les mots-clés que RecipeSchema et ReceiptSchema emploient
 * sont pris en charge, tout autre mot-clé est une erreur de programmation.
 */
class JsonSchemaCheckerTest extends TestCase
{
    private JsonSchemaChecker $checker;

    protected function setUp(): void
    {
        $this->checker = new JsonSchemaChecker();
    }

    /** @param list<string> $messages */
    private static function assertSomeMessageStartsWith(string $path, array $messages): void
    {
        self::assertNotSame([], $messages, sprintf('Au moins un message était attendu pour %s.', $path));
        foreach ($messages as $message) {
            if (str_starts_with($message, $path)) {
                self::assertTrue(true);

                return;
            }
        }

        self::fail(sprintf("Aucun message ne commence par %s : %s", $path, json_encode($messages, \JSON_UNESCAPED_UNICODE)));
    }

    /** @return array<string, mixed> */
    private static function recipe(): array
    {
        return [
            'recipeName' => 'Omelette aux tomates',
            'feasibility' => 'ready',
            'servings' => 2,
            'preparationTime' => 15,
            'summary' => 'Une omelette simple.',
            'ingredientsFromInventory' => [
                ['key' => 'oeuf', 'label' => 'Œufs', 'quantity' => 4, 'unit' => 'piece', 'essential' => true, 'assumedCut' => 'none'],
                ['key' => 'tomate', 'label' => 'Tomates', 'quantity' => 200.5, 'unit' => 'g', 'essential' => false, 'assumedCut' => 'none'],
            ],
            'missingIngredients' => [
                ['label' => 'Sel', 'quantity' => 1, 'unit' => 'g', 'essential' => false],
            ],
            'substitutions' => [
                ['original' => 'Beurre', 'replacedBy' => 'Huile', 'reason' => 'Plus facile.'],
            ],
            'steps' => [
                ['text' => 'Battre les œufs.', 'minutes' => 2, 'attention' => 'active', 'after' => [], 'equipment' => 'none', 'ovenTemperature' => 0],
                ['text' => 'Cuire.', 'minutes' => 4.5, 'attention' => 'active', 'after' => [1], 'equipment' => 'none', 'ovenTemperature' => 0],
            ],
            'spices' => [
                ['label' => 'Poivre', 'key' => '', 'amount' => 1, 'measure' => 'pinch', 'step' => 2, 'technique' => 'sprinkle_to_serve', 'how' => 'Au moment de servir.'],
            ],
            'stockConsumptionProposal' => [
                ['key' => 'oeuf', 'label' => 'Œufs', 'quantity' => 4, 'unit' => 'piece'],
            ],
            'includesSideDish' => false,
            'utensils' => ['Poêle'],
            'foodGroups' => [
                ['group' => 'protein', 'ingredient' => 'Œufs'],
                ['group' => 'vegetable', 'ingredient' => 'Tomates'],
            ],
        ];
    }

    /** @return array<string, mixed> */
    private static function receipt(): array
    {
        return [
            'store' => 'SUPER MARCHE',
            'receiptDate' => '2026-12-18',
            'total' => 23.4,
            'lines' => [
                [
                    'rawLabel' => 'LAIT DEMI ECR 6X1L',
                    'expandedName' => 'Lait demi-écrémé',
                    'isFood' => true,
                    'quantity' => 1,
                    'packageQuantity' => 1,
                    'packageUnit' => 'l',
                    'lineTotal' => 7.2,
                ],
                [
                    'rawLabel' => 'LESSIVE',
                    'expandedName' => '',
                    'isFood' => false,
                    'quantity' => 1,
                    'packageQuantity' => 0,
                    'packageUnit' => '',
                    'lineTotal' => 8,
                ],
            ],
        ];
    }

    // --- les schémas réels ---------------------------------------------------

    public function testAConformingRecipeDocumentPassesTheRecipeSchema(): void
    {
        self::assertSame([], $this->checker->check(['recipes' => [self::recipe()]], RecipeSchema::definition()));
        self::assertSame([], $this->checker->check(['recipes' => []], RecipeSchema::definition()));
    }

    public function testAConformingReceiptDocumentPassesTheReceiptSchema(): void
    {
        self::assertSame([], $this->checker->check(self::receipt(), ReceiptSchema::definition()));
    }

    public function testADecodedJsonDocumentPassesToo(): void
    {
        $decoded = json_decode(json_encode(['recipes' => [self::recipe()]], \JSON_THROW_ON_ERROR), true, 512, \JSON_THROW_ON_ERROR);

        self::assertSame([], $this->checker->check($decoded, RecipeSchema::definition()));
    }

    // --- ce qui est refusé, avec le chemin fautif ---------------------------

    public function testAMissingRequiredPropertyIsReportedAtItsObject(): void
    {
        $recipe = self::recipe();
        unset($recipe['servings']);

        $messages = $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$.recipes[0]', $messages);
    }

    public function testAMissingRequiredPropertyAtTheRootIsReported(): void
    {
        $messages = $this->checker->check([], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$', $messages);
    }

    public function testAWrongSimpleTypeIsReportedAtItsPath(): void
    {
        $recipe = self::recipe();
        $recipe['servings'] = 'deux';

        $messages = $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$.recipes[0].servings', $messages);
    }

    public function testAFractionIsNotAnInteger(): void
    {
        $recipe = self::recipe();
        $recipe['servings'] = 2.5;

        self::assertSomeMessageStartsWith(
            '$.recipes[0].servings',
            $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition()),
        );
    }

    public function testAJsonIntegerIsAcceptedWhereANumberIsExpected(): void
    {
        $receipt = self::receipt();
        $receipt['total'] = 23;

        self::assertSame([], $this->checker->check($receipt, ReceiptSchema::definition()));
    }

    public function testAStringIsNotANumber(): void
    {
        $receipt = self::receipt();
        $receipt['total'] = '23,40';

        self::assertSomeMessageStartsWith('$.total', $this->checker->check($receipt, ReceiptSchema::definition()));
    }

    public function testABooleanIsNotAnInteger(): void
    {
        $receipt = self::receipt();
        $receipt['lines'][0]['quantity'] = true;

        self::assertSomeMessageStartsWith('$.lines[0].quantity', $this->checker->check($receipt, ReceiptSchema::definition()));
    }

    public function testATypeListAcceptsAnyOfItsTypes(): void
    {
        $schema = ['type' => 'object', 'properties' => ['name' => ['type' => ['string', 'null']]]];

        self::assertSame([], $this->checker->check(['name' => 'Léa'], $schema));
        self::assertSame([], $this->checker->check(['name' => null], $schema));
    }

    public function testATypeListRefusesAnyOtherType(): void
    {
        $schema = ['type' => 'object', 'properties' => ['name' => ['type' => ['string', 'null']]]];

        self::assertSomeMessageStartsWith('$.name', $this->checker->check(['name' => 12], $schema));
    }

    public function testAValueOutsideTheEnumIsReportedAtItsPath(): void
    {
        $recipe = self::recipe();
        $recipe['feasibility'] = 'maybe';

        self::assertSomeMessageStartsWith(
            '$.recipes[0].feasibility',
            $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition()),
        );
    }

    public function testAnEnumInsideANestedArrayIsReportedWithItsIndexes(): void
    {
        $recipe = self::recipe();
        $recipe['ingredientsFromInventory'][1]['unit'] = 'tasse';

        self::assertSomeMessageStartsWith(
            '$.recipes[0].ingredientsFromInventory[1].unit',
            $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition()),
        );
    }

    public function testAnExtraPropertyIsRefusedWhenAdditionalPropertiesIsFalse(): void
    {
        $recipe = self::recipe();
        $recipe['difficulty'] = 'facile';

        $messages = $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$.recipes[0]', $messages);
    }

    public function testAnExtraPropertyIsAcceptedWhenAdditionalPropertiesIsNotFalse(): void
    {
        $schema = ['type' => 'object', 'properties' => ['a' => ['type' => 'string']]];

        self::assertSame([], $this->checker->check(['a' => 'x', 'b' => 1], $schema));
    }

    public function testAnArrayItemThatDoesNotConformIsReportedAtItsIndex(): void
    {
        $messages = $this->checker->check(['recipes' => [self::recipe(), 'une recette']], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$.recipes[1]', $messages);
    }

    public function testAnObjectIsNotAnArray(): void
    {
        $messages = $this->checker->check(['recipes' => ['a' => 1]], RecipeSchema::definition());

        self::assertSomeMessageStartsWith('$.recipes', $messages);
    }

    public function testTheRootTypeIsChecked(): void
    {
        self::assertSomeMessageStartsWith('$', $this->checker->check('texte', ReceiptSchema::definition()));
    }

    public function testEveryMessageStartsWithAPath(): void
    {
        $recipe = self::recipe();
        $recipe['servings'] = 'deux';
        $recipe['feasibility'] = 'maybe';
        unset($recipe['summary']);

        $messages = $this->checker->check(['recipes' => [$recipe]], RecipeSchema::definition());

        self::assertNotSame([], $messages);
        foreach ($messages as $message) {
            self::assertStringStartsWith('$', $message);
        }
    }

    // --- les mots-clés non pris en charge ------------------------------------

    public function testAnUnsupportedKeywordRaisesALogicExceptionThatNamesIt(): void
    {
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('pattern');

        $this->checker->check('abc', ['type' => 'string', 'pattern' => '^a']);
    }

    public function testAnUnsupportedKeywordNestedInAPropertyIsRaisedToo(): void
    {
        $schema = ['type' => 'object', 'properties' => ['code' => ['type' => 'string', 'pattern' => '^[A-Z]+$']]];

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('pattern');

        $this->checker->check(['code' => 'ABC'], $schema);
    }

    public function testDescriptionIsIgnored(): void
    {
        $schema = ['type' => 'object', 'description' => 'Un objet.', 'properties' => [
            'name' => ['type' => 'string', 'description' => 'Un nom.'],
        ]];

        self::assertSame([], $this->checker->check(['name' => 'Léa'], $schema));
        self::assertSomeMessageStartsWith('$.name', $this->checker->check(['name' => 3], $schema));
    }
}
