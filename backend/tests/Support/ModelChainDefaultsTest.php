<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Dotenv\Dotenv;

/**
 * Les chaînes de modèles retenues par défaut dans backend/.env restent dans
 * l'ordre des candidates, et le README montre exactement ces valeurs ainsi que
 * la façon de les régler chez l'hébergeur et de les contrôler.
 */
final class ModelChainDefaultsTest extends TestCase
{
    private const RECIPE_CANDIDATES = ['gemini-4-hydrogen', 'gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash'];
    private const RECEIPT_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
    private const KNOWN_MODELS = ['gemini-4-hydrogen', 'gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
    private const TASK_VARIABLES = ['GEMINI_RECIPE_MODEL', 'GEMINI_RECEIPT_MODEL', 'GEMINI_RECIPE_THINKING', 'GEMINI_RECEIPT_THINKING'];

    public function testTheRecipeChainIsEmptyOrAnOrderedSubsetOfTheCandidates(): void
    {
        $this->assertOrderedSubsetOrEmpty('GEMINI_RECIPE_MODEL', self::RECIPE_CANDIDATES);
    }

    public function testTheReceiptChainIsEmptyOrAnOrderedSubsetOfTheCandidates(): void
    {
        $models = $this->assertOrderedSubsetOrEmpty('GEMINI_RECEIPT_MODEL', self::RECEIPT_CANDIDATES);

        self::assertNotContains('gemini-3.8-flash', $models, 'GEMINI_RECEIPT_MODEL must not contain gemini-3.8-flash.');
        self::assertNotContains('gemini-helium', $models, 'GEMINI_RECEIPT_MODEL must not contain gemini-helium.');
    }

    public function testTheThinkingLevelsAreSetLowerForReceipts(): void
    {
        $env = $this->env();

        self::assertArrayHasKey('GEMINI_RECIPE_THINKING', $env, 'backend/.env does not declare GEMINI_RECIPE_THINKING.');
        self::assertContains(
            $env['GEMINI_RECIPE_THINKING'],
            ['low', 'medium', 'high'],
            sprintf('GEMINI_RECIPE_THINKING must be low, medium or high, got "%s".', $env['GEMINI_RECIPE_THINKING']),
        );

        self::assertArrayHasKey('GEMINI_RECEIPT_THINKING', $env, 'backend/.env does not declare GEMINI_RECEIPT_THINKING.');
        self::assertSame('low', $env['GEMINI_RECEIPT_THINKING'], 'GEMINI_RECEIPT_THINKING must be low.');
    }

    public function testTheFallbackModelsProvidersAndKeysStayAsExpected(): void
    {
        $env = $this->env();

        self::assertArrayHasKey('GEMINI_MODEL', $env, 'backend/.env does not declare GEMINI_MODEL.');
        foreach ($this->models($env['GEMINI_MODEL']) as $model) {
            self::assertContains($model, self::KNOWN_MODELS, sprintf('GEMINI_MODEL contains the unexpected model "%s".', $model));
        }

        self::assertArrayHasKey('RECIPE_PROVIDER', $env, 'backend/.env does not declare RECIPE_PROVIDER.');
        self::assertSame('gemini', trim(explode(',', $env['RECIPE_PROVIDER'])[0]), 'The first recipe provider must be gemini.');

        self::assertSame('', $env['GEMINI_API_KEY'] ?? null, 'GEMINI_API_KEY must be declared empty in backend/.env.');
        self::assertSame('', $env['ANTHROPIC_API_KEY'] ?? null, 'ANTHROPIC_API_KEY must be declared empty in backend/.env.');
    }

    public function testTheReadmeShowsTheTaskVariablesExactlyAsInTheEnvironmentFile(): void
    {
        $readmeLines = $this->lines($this->file('README.md'));

        foreach (self::TASK_VARIABLES as $name) {
            $envLine = $this->envLine($name);
            self::assertNotNull($envLine, sprintf('backend/.env has no %s= line.', $name));
            self::assertContains($envLine, $readmeLines, sprintf('README.md has no line "%s" identical to backend/.env.', $envLine));
        }
    }

    public function testTheReadmeDocumentsTheChainCheckAndTheHostingVariables(): void
    {
        $readme = $this->file('README.md');

        self::assertTrue(
            str_contains($readme, 'php bin/console app:model-chain:check'),
            'README.md does not show the command php bin/console app:model-chain:check.',
        );
        self::assertTrue($this->hasHeadingContaining('Contrôle de chaîne'), 'README.md has no heading containing "Contrôle de chaîne".');
        self::assertTrue(str_contains($readme, 'ANTHROPIC_MODEL'), 'README.md does not mention ANTHROPIC_MODEL.');

        $hosting = $this->levelTwoSection("## Héberger l'API");
        self::assertNotNull($hosting, "README.md has no \"## Héberger l'API\" section.");
        foreach (self::TASK_VARIABLES as $name) {
            self::assertTrue(str_contains($hosting, $name), sprintf("The \"## Héberger l'API\" section does not name %s.", $name));
        }
    }

    /** Positive witness: the readers find what the repository already contains. */
    public function testTheReadersFindElementsThatAlreadyExist(): void
    {
        self::assertSame('RECIPE_PROVIDER=gemini', $this->envLine('RECIPE_PROVIDER'));
        self::assertContains('RECIPE_PROVIDER=gemini', $this->lines($this->file('README.md')));
        self::assertTrue($this->hasHeadingContaining('Clé du générateur de recettes'));

        $hosting = $this->levelTwoSection("## Héberger l'API");
        self::assertNotNull($hosting);
        self::assertStringContainsString('GEMINI_API_KEY', $hosting);
        self::assertStringNotContainsString('## Installer et mettre à jour', $hosting);

        self::assertSame(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], $this->models('gemini-3.6-flash,gemini-3.5-flash-lite'));
    }

    /**
     * @param list<string> $candidates
     *
     * @return list<string>
     */
    private function assertOrderedSubsetOrEmpty(string $name, array $candidates): array
    {
        $env = $this->env();
        self::assertArrayHasKey($name, $env, sprintf('backend/.env does not declare %s.', $name));

        $models = $this->models($env[$name]);
        $previous = -1;
        foreach ($models as $model) {
            $index = array_search($model, $candidates, true);
            self::assertIsInt($index, sprintf('%s contains "%s", which is not a candidate (%s).', $name, $model, implode(',', $candidates)));
            self::assertGreaterThan(
                $previous,
                $index,
                sprintf('%s must list its models once each, in the order %s; got "%s".', $name, implode(',', $candidates), $env[$name]),
            );
            $previous = $index;
        }

        return $models;
    }

    /** @return list<string> */
    private function models(string $value): array
    {
        if ('' === trim($value)) {
            return [];
        }

        $models = array_map('trim', explode(',', $value));
        foreach ($models as $model) {
            self::assertNotSame('', $model, sprintf('The list "%s" has an empty element.', $value));
        }

        return $models;
    }

    /** @return array<string, string> */
    private function env(): array
    {
        return (new Dotenv())->parse($this->file('backend/.env'));
    }

    private function envLine(string $name): ?string
    {
        foreach ($this->lines($this->file('backend/.env')) as $line) {
            if (str_starts_with($line, $name.'=')) {
                return $line;
            }
        }

        return null;
    }

    private function hasHeadingContaining(string $text): bool
    {
        foreach ($this->lines($this->file('README.md')) as $line) {
            if (1 === preg_match('/^#{1,6} /', $line) && str_contains($line, $text)) {
                return true;
            }
        }

        return false;
    }

    /** The section from the level-2 heading starting with $heading to the next level-2 heading. */
    private function levelTwoSection(string $heading): ?string
    {
        $section = null;
        foreach ($this->lines($this->file('README.md')) as $line) {
            if (null === $section) {
                if (str_starts_with($line, $heading)) {
                    $section = [$line];
                }

                continue;
            }
            if (str_starts_with($line, '## ')) {
                break;
            }
            $section[] = $line;
        }

        return null === $section ? null : implode("\n", $section);
    }

    /** @return list<string> */
    private function lines(string $content): array
    {
        return preg_split('/\R/', $content) ?: [];
    }

    private function file(string $relativePath): string
    {
        $content = file_get_contents(dirname(__DIR__, 3).'/'.$relativePath);
        self::assertIsString($content, $relativePath);

        return $content;
    }
}
