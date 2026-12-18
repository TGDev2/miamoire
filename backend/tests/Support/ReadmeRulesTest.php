<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Enum\GroceryReturnDecision;
use App\Service\HouseholdAccessKey;
use PHPUnit\Framework\TestCase;

/**
 * Le README est la référence des règles : il ne doit pas décrire ce que le code
 * n'applique pas (une décision de retour de courses inconnue, un code d'accès
 * que le validateur refuserait).
 */
final class ReadmeRulesTest extends TestCase
{
    private const ACCESS_KEY_PATTERN = '/\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){4}\b/';

    public function testTheReadmeNoLongerMentionsTheShortDateDecision(): void
    {
        $readme = $this->file('README.md');

        self::assertFalse(str_contains($readme, 'short_date'), 'README still documents the short_date decision.');
        self::assertFalse(
            str_contains($readme, 'still asks for its printed date'),
            'README still says a line asks for its printed date.',
        );
    }

    public function testEveryDocumentedGroceryReturnDecisionExists(): void
    {
        $documented = $this->documentedDecisions();
        self::assertNotSame([], $documented, 'The decision table must list at least one decision.');

        $known = array_map(static fn (GroceryReturnDecision $case): string => $case->value, GroceryReturnDecision::cases());

        foreach ($documented as $decision) {
            self::assertContains($decision, $known, sprintf('README documents the unknown decision "%s".', $decision));
        }
    }

    public function testEveryAccessKeyExampleIsAcceptedByTheValidator(): void
    {
        $validator = new HouseholdAccessKey();

        $readmeExamples = $this->accessKeyExamples($this->file('README.md'));
        self::assertNotSame([], $readmeExamples, 'The README must show at least one access key example.');

        $examples = [
            ...$readmeExamples,
            ...$this->accessKeyExamples($this->file('backend/src/Service/HouseholdAccessKey.php')),
        ];

        foreach ($examples as $example) {
            self::assertTrue($validator->looksValid($example), sprintf('Example "%s" is rejected by looksValid().', $example));
        }
    }

    public function testTheRejectedExampleIsGoneFromBothFiles(): void
    {
        foreach (['README.md', 'backend/src/Service/HouseholdAccessKey.php'] as $path) {
            $content = $this->file($path);

            self::assertFalse(str_contains($content, '4TVB'), $path.' still contains the rejected example "4TVB".');
            self::assertFalse(str_contains($content, '4tvb'), $path.' still contains the rejected example "4tvb".');
        }
    }

    /** @return list<string> the backticked values of the first column of the `decision` table */
    private function documentedDecisions(): array
    {
        $decisions = [];
        $inTable = false;

        foreach (preg_split('/\R/', $this->file('README.md')) ?: [] as $line) {
            if (!$inTable) {
                $inTable = str_starts_with($line, '| `decision` |');

                continue;
            }

            if (!str_starts_with($line, '|')) {
                break;
            }

            $firstColumn = trim(explode('|', $line)[1] ?? '');
            if ('' === $firstColumn || 1 === preg_match('/^:?-+:?$/', $firstColumn)) {
                continue; // separator row
            }

            preg_match_all('/`([^`]+)`/', $firstColumn, $matches);
            array_push($decisions, ...$matches[1]);
        }

        return $decisions;
    }

    /** @return list<string> */
    private function accessKeyExamples(string $content): array
    {
        preg_match_all(self::ACCESS_KEY_PATTERN, $content, $matches);

        return array_values(array_unique($matches[0]));
    }

    private function file(string $relativePath): string
    {
        $content = file_get_contents(dirname(__DIR__, 3).'/'.$relativePath);
        self::assertIsString($content, $relativePath);

        return $content;
    }
}
