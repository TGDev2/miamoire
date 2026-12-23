<?php

declare(strict_types=1);

namespace App\Tests\Service\Ai\Safety;

use App\Service\Ai\Safety\DietaryGuard;
use App\Service\Ai\Safety\ExclusionText;
use App\Service\TextNormalizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** How a typed exclusion is split and cleaned before anything is searched. */
class ExclusionTextTest extends TestCase
{
    /** @return iterable<string, array{string, list<string>}> */
    public static function entries(): iterable
    {
        yield 'a single food' => ['Brocoli', ['brocoli']];
        yield 'a separator followed by a conjunction' => ['kiwi, et fraise', ['kiwi', 'fraise']];
        yield 'et/ou' => ['kiwi et/ou fraise', ['kiwi', 'fraise']];
        yield 'an unfinished enumeration' => ['kiwi et', ['kiwi']];
        yield 'letters inside a word do not split' => ['poulet, fourme', ['poulet', 'fourme']];
        yield 'an introduction in the plural' => ['Allergies aux fraises', ['fraises']];
        yield 'an article without introduction' => ['aux kiwis', ['kiwis']];
        yield 'an article inside the food is kept' => ['pommes de terre', ['pommes de terre']];
        yield 'an elided article' => ['pas d\'ananas', ['ananas']];
        yield 'nothing named' => [' , et les / sans ', []];
        yield 'an empty entry' => ['', []];
    }

    /** @param list<string> $foods */
    #[DataProvider('entries')]
    public function testAnEntryIsReadAsTheFoodsItNames(string $entry, array $foods): void
    {
        self::assertSame($foods, array_column(ExclusionText::parse($entry, new TextNormalizer()), 'food'));
    }

    public function testTheLabelIsTheElementAsTyped(): void
    {
        $elements = ExclusionText::parse('Allergie aux Fraises ;  Kiwi ', new TextNormalizer());

        self::assertSame(['Allergie aux Fraises', 'Kiwi'], array_column($elements, 'label'));
    }

    /** An entry that names no food must not turn into a pattern that matches everything. */
    public function testAnEntryThatNamesNoFoodExcludesNothing(): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), [' , et les ']);

        self::assertTrue($guard->isEmpty());
        self::assertNull($guard->inspect('Cuire les carottes', 'étape'));
    }

    /** One label for the prompt, but « lactose » keeps its own rule. */
    public function testTwoEntriesOfTheSameFamilyShareOneLabel(): void
    {
        $guard = new DietaryGuard(new TextNormalizer(), ['lait', 'lactose']);

        self::assertSame(['Lait et produits laitiers'], $guard->exclusions());
        self::assertNotNull($guard->inspect('Lait sans lactose', 'étape'));
    }
}
