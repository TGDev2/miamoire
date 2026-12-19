<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Service\Ai\Generator\ModelTimeBudget;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Dotenv\Dotenv;

/**
 * Le délai par tentative et le budget total de la chaîne de modèles sont réglables
 * par l'environnement, leurs valeurs par défaut laissent une marge sous les limites
 * du serveur et du client mobile, et le README les documente.
 */
final class ModelTimeBudgetDefaultsTest extends KernelTestCase
{
    private const ATTEMPT = 'MODEL_ATTEMPT_TIMEOUT';
    private const BUDGET = 'MODEL_CHAIN_BUDGET';
    private const MARGIN = 20.0;
    private const SLOWEST_MEASURED_SECONDS = 30.6;

    /** @var array<string, array{server: ?string, env: ?string}> */
    private array $saved = [];

    protected function tearDown(): void
    {
        $this->restoreEnvironment();
        self::ensureKernelShutdown();
        parent::tearDown();
    }

    /** backend/.env donne 45 et 90, par l'analyse de Dotenv et par des lignes exactes. */
    public function testTheEnvironmentFileDeclaresTheDefaultTimeSettings(): void
    {
        $env = $this->env();

        self::assertArrayHasKey(self::ATTEMPT, $env, 'backend/.env does not declare MODEL_ATTEMPT_TIMEOUT.');
        self::assertSame('45', $env[self::ATTEMPT], 'MODEL_ATTEMPT_TIMEOUT must be 45 in backend/.env.');
        self::assertArrayHasKey(self::BUDGET, $env, 'backend/.env does not declare MODEL_CHAIN_BUDGET.');
        self::assertSame('90', $env[self::BUDGET], 'MODEL_CHAIN_BUDGET must be 90 in backend/.env.');

        $lines = $this->lines($this->file('backend/.env'));
        self::assertContains('MODEL_ATTEMPT_TIMEOUT=45', $lines, 'backend/.env has no exact line MODEL_ATTEMPT_TIMEOUT=45.');
        self::assertContains('MODEL_CHAIN_BUDGET=90', $lines, 'backend/.env has no exact line MODEL_CHAIN_BUDGET=90.');
    }

    /** Le budget total laisse 20 s sous le serveur et le client mobile. */
    public function testTheChainBudgetLeavesAMarginUnderTheServerAndTheMobileClient(): void
    {
        $budget = $this->envSeconds(self::BUDGET);
        $server = $this->serverLimitSeconds();
        $mobile = min(
            $this->mobileTimeoutSeconds('suggestRecipes:'),
            $this->mobileTimeoutSeconds('readReceipt:'),
        );

        self::assertLessThanOrEqual(
            $server,
            $budget + self::MARGIN,
            sprintf('MODEL_CHAIN_BUDGET (%s) + %s must be at most max_execution_time (%s) in backend/docker/php.ini.', $budget, self::MARGIN, $server),
        );
        self::assertLessThanOrEqual(
            $mobile,
            $budget + self::MARGIN,
            sprintf('MODEL_CHAIN_BUDGET (%s) + %s must be at most the smallest mobile timeout (%s s).', $budget, self::MARGIN, $mobile),
        );
    }

    /** Le budget total contient deux tentatives complètes, et une tentative dépasse la plus lente réponse mesurée. */
    public function testTheAttemptTimeoutFitsTwiceInTheBudgetAndExceedsTheSlowestMeasuredAnswer(): void
    {
        $attempt = $this->envSeconds(self::ATTEMPT);
        $budget = $this->envSeconds(self::BUDGET);

        self::assertLessThanOrEqual(
            $budget,
            2 * $attempt,
            sprintf('2 x MODEL_ATTEMPT_TIMEOUT (%s) must be at most MODEL_CHAIN_BUDGET (%s).', 2 * $attempt, $budget),
        );
        self::assertGreaterThan(
            self::SLOWEST_MEASURED_SECONDS,
            $attempt,
            sprintf('MODEL_ATTEMPT_TIMEOUT (%s) must exceed the slowest measured answer (%s s).', $attempt, self::SLOWEST_MEASURED_SECONDS),
        );
    }

    /** Le README montre les deux lignes exactes et nomme les réglages dans « Héberger l'API ». */
    public function testTheReadmeShowsTheTimeSettingsAndNamesThemInTheHostingSection(): void
    {
        $lines = $this->lines($this->file('README.md'));
        self::assertContains('MODEL_ATTEMPT_TIMEOUT=45', $lines, 'README.md has no exact line MODEL_ATTEMPT_TIMEOUT=45.');
        self::assertContains('MODEL_CHAIN_BUDGET=90', $lines, 'README.md has no exact line MODEL_CHAIN_BUDGET=90.');

        $hosting = $this->readmeSection('Héberger l\'API', 2);
        self::assertNotNull($hosting, 'README.md has no "## Héberger l\'API" section.');
        foreach ([self::ATTEMPT, self::BUDGET] as $name) {
            self::assertStringContainsString($name, $hosting, sprintf('The "## Héberger l\'API" section does not name %s.', $name));
        }
    }

    /** La section du secours explique les réglages, leurs mesures et la phrase du budget écoulé. */
    public function testTheFallbackSectionExplainsTheTimeSettings(): void
    {
        $section = $this->readmeSection('Le secours, quand le quota gratuit tombe', 4);
        self::assertNotNull($section, 'README.md has no "Le secours, quand le quota gratuit tombe" section.');

        $text = $this->collapse($section);
        foreach ([
            self::ATTEMPT,
            self::BUDGET,
            '21,1 s',
            '30,6 s',
            '8,1 s',
            'Le temps de réponse est écoulé avant l\'option de secours suivante.',
        ] as $expected) {
            self::assertTrue(str_contains($text, $expected), sprintf('The fallback section does not contain "%s".', $expected));
        }
    }

    /** Le README ne parle plus d'un délai de 90 s. */
    public function testTheReadmeNoLongerMentionsANinetySecondTimeout(): void
    {
        self::assertFalse(str_contains($this->file('README.md'), 'délai de 90 s'), 'README.md still contains "délai de 90 s".');
    }

    /** Le conteneur donne à la fabrique, et à son générateur Gemini, le budget par défaut de 45 s et 90 s. */
    public function testTheContainerGivesTheDefaultTimeBudgetToTheFactoryAndItsGeminiGenerator(): void
    {
        $budget = $this->bootedFactoryBudget();

        self::assertEqualsWithDelta(45.0, $budget->attemptSeconds(), 0.001, 'The factory budget must give 45 s per attempt by default.');
        self::assertEqualsWithDelta(90.0, $budget->chainSeconds(), 0.001, 'The factory budget must give 90 s for the chain by default.');
    }

    /** MODEL_ATTEMPT_TIMEOUT et MODEL_CHAIN_BUDGET de l'environnement l'emportent sur les défauts. */
    public function testTheContainerHonoursTheEnvironmentOverride(): void
    {
        $this->setEnvironment(self::ATTEMPT, '20');
        $this->setEnvironment(self::BUDGET, '60');

        $budget = $this->bootedFactoryBudget();

        self::assertEqualsWithDelta(20.0, $budget->attemptSeconds(), 0.001, 'MODEL_ATTEMPT_TIMEOUT=20 must give 20 s per attempt.');
        self::assertEqualsWithDelta(60.0, $budget->chainSeconds(), 0.001, 'MODEL_CHAIN_BUDGET=60 must give 60 s for the chain.');
    }

    /** Après la surcharge, $_SERVER et $_ENV retrouvent leurs valeurs d'avant et un nouveau noyau revoit 45 s et 90 s. */
    public function testTheOverrideLeavesNothingBehindInTheGlobals(): void
    {
        $before = [];
        foreach ([self::ATTEMPT, self::BUDGET] as $name) {
            $before[$name] = [array_key_exists($name, $_SERVER), $_SERVER[$name] ?? null, array_key_exists($name, $_ENV), $_ENV[$name] ?? null];
        }

        $this->setEnvironment(self::ATTEMPT, '20');
        $this->setEnvironment(self::BUDGET, '60');
        $overridden = $this->bootedFactoryBudget();
        self::assertEqualsWithDelta(20.0, $overridden->attemptSeconds(), 0.001, 'MODEL_ATTEMPT_TIMEOUT=20 must give 20 s per attempt.');
        self::assertEqualsWithDelta(60.0, $overridden->chainSeconds(), 0.001, 'MODEL_CHAIN_BUDGET=60 must give 60 s for the chain.');

        $this->restoreEnvironment();
        self::ensureKernelShutdown();

        foreach ($before as $name => [$hadServer, $server, $hadEnv, $env]) {
            self::assertSame($hadServer, array_key_exists($name, $_SERVER), sprintf('$_SERVER[%s] presence was not restored.', $name));
            self::assertSame($server, $_SERVER[$name] ?? null, sprintf('$_SERVER[%s] was not restored.', $name));
            self::assertSame($hadEnv, array_key_exists($name, $_ENV), sprintf('$_ENV[%s] presence was not restored.', $name));
            self::assertSame($env, $_ENV[$name] ?? null, sprintf('$_ENV[%s] was not restored.', $name));
        }

        $restored = $this->bootedFactoryBudget();
        self::assertEqualsWithDelta(45.0, $restored->attemptSeconds(), 0.001, 'After the override, a new kernel must see 45 s per attempt again.');
        self::assertEqualsWithDelta(90.0, $restored->chainSeconds(), 0.001, 'After the override, a new kernel must see 90 s for the chain again.');
    }

    // --- witnesses: each reader answers yes on what the repository already contains -----------

    public function testWitnessTheEnvironmentReadersFindWhatAlreadyExists(): void
    {
        self::assertSame('medium', $this->env()['GEMINI_RECIPE_THINKING'] ?? null);
        self::assertContains('GEMINI_RECEIPT_THINKING=low', $this->lines($this->file('backend/.env')));
    }

    public function testWitnessTheLimitReadersFindTheRealLimits(): void
    {
        self::assertSame(120.0, $this->serverLimitSeconds());
        self::assertSame(120.0, $this->mobileTimeoutSeconds('suggestRecipes:'));
        self::assertSame(120.0, $this->mobileTimeoutSeconds('readReceipt:'));
    }

    public function testWitnessTheReadmeSectionReaderFindsExistingSectionsAndSkipsCodeBlocks(): void
    {
        $fallback = $this->readmeSection('Le secours, quand le quota gratuit tombe', 4);
        self::assertNotNull($fallback);
        self::assertStringContainsString('GEMINI_RECIPE_MODEL', $this->collapse($fallback));
        self::assertStringNotContainsString('#### Contrôle de chaîne', $fallback);

        $hosting = $this->readmeSection('Héberger l\'API', 2);
        self::assertNotNull($hosting);
        self::assertStringContainsString('GEMINI_API_KEY', $hosting);
        self::assertStringNotContainsString('## Installer et mettre à jour', $hosting);

        self::assertNull($this->readmeSection('Une section qui n\'existe pas', 2));
    }

    public function testWitnessTheSectionReaderIgnoresHeadingLookalikesInsideCodeBlocks(): void
    {
        $readme = $this->file('README.md');
        $inCode = false;
        $lookalike = null;
        foreach ($this->lines($readme) as $line) {
            if (str_starts_with(ltrim($line), '```')) {
                $inCode = !$inCode;

                continue;
            }
            if ($inCode && 1 === preg_match('/^#{1,4} \S/', $line)) {
                $lookalike = $line;

                break;
            }
        }
        self::assertNotNull($lookalike, 'The README has no "# ..." line inside a code block to witness.');

        $title = trim((string) preg_replace('/^#{1,4} /', '', $lookalike));
        self::assertNull($this->readmeSection($title, 4), sprintf('A "# ..." line inside a code block is not a heading: "%s".', $lookalike));
    }

    // --- helpers -------------------------------------------------------------------------------

    private function bootedFactoryBudget(): ModelTimeBudget
    {
        self::bootKernel();
        $factory = static::getContainer()->get(RecipeGeneratorFactory::class);
        self::assertInstanceOf(RecipeGeneratorFactory::class, $factory);

        $budget = (new \ReflectionProperty($factory, 'timeBudget'))->getValue($factory);
        self::assertInstanceOf(ModelTimeBudget::class, $budget, 'RecipeGeneratorFactory must hold a ModelTimeBudget.');

        $gemini = (new \ReflectionProperty($factory, 'gemini'))->getValue($factory);
        self::assertIsObject($gemini);
        self::assertSame(
            $budget,
            (new \ReflectionProperty($gemini, 'timeBudget'))->getValue($gemini),
            'The factory and its Gemini generator must share the same ModelTimeBudget instance.',
        );

        return $budget;
    }

    private function restoreEnvironment(): void
    {
        foreach ($this->saved as $name => $before) {
            if (null === $before['server']) {
                unset($_SERVER[$name]);
            } else {
                $_SERVER[$name] = $before['server'];
            }
            if (null === $before['env']) {
                unset($_ENV[$name]);
            } else {
                $_ENV[$name] = $before['env'];
            }
        }
        $this->saved = [];
    }

    private function setEnvironment(string $name, string $value): void
    {
        if (!isset($this->saved[$name])) {
            $this->saved[$name] = ['server' => $_SERVER[$name] ?? null, 'env' => $_ENV[$name] ?? null];
        }
        $_SERVER[$name] = $value;
        $_ENV[$name] = $value;
    }

    /** @return array<string, string> */
    private function env(): array
    {
        return (new Dotenv())->parse($this->file('backend/.env'));
    }

    private function envSeconds(string $name): float
    {
        $env = $this->env();
        self::assertArrayHasKey($name, $env, sprintf('backend/.env does not declare %s.', $name));
        self::assertIsNumeric($env[$name], sprintf('%s in backend/.env is not a number: "%s".', $name, $env[$name]));

        return (float) $env[$name];
    }

    private function serverLimitSeconds(): float
    {
        $matched = preg_match('/^\s*max_execution_time\s*=\s*(\d+)/m', $this->file('backend/docker/php.ini'), $matches);
        self::assertSame(1, $matched, 'backend/docker/php.ini has no max_execution_time.');

        return (float) $matches[1];
    }

    private function mobileTimeoutSeconds(string $name): float
    {
        $client = $this->file('mobile/src/api/client.ts');
        $position = strpos($client, $name);
        self::assertNotFalse($position, sprintf('mobile/src/api/client.ts has no "%s".', $name));

        $matched = preg_match('/ms:\s*([\d_]+)/', substr($client, $position), $matches);
        self::assertSame(1, $matched, sprintf('mobile/src/api/client.ts has no "ms: <number>" after "%s".', $name));

        return (float) str_replace('_', '', $matches[1]) / 1000;
    }

    /**
     * The section from the heading starting with $title (level 1 to 4) to the next
     * heading of the same or a higher level, outside code blocks, without the heading lines.
     */
    private function readmeSection(string $title, int $level): ?string
    {
        $section = null;
        $inCode = false;
        foreach ($this->lines($this->file('README.md')) as $line) {
            if (str_starts_with(ltrim($line), '```')) {
                $inCode = !$inCode;
                if (null !== $section) {
                    $section[] = $line;
                }

                continue;
            }

            $isHeading = !$inCode && 1 === preg_match('/^(#{1,4}) (.*)$/', $line, $heading);
            if ($isHeading) {
                if (null !== $section && \strlen($heading[1]) <= $level) {
                    break;
                }
                if (null === $section && \strlen($heading[1]) === $level && str_starts_with($heading[2], $title)) {
                    $section = [];
                }

                continue;
            }

            if (null !== $section) {
                $section[] = $line;
            }
        }

        return null === $section ? null : implode("\n", $section);
    }

    private function collapse(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $text));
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
