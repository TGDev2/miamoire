<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/**
 * Merging to main publishes the work: the CI must keep running the whole
 * suite on both triggers, and the Android distribution must stay manual.
 */
final class CiWorkflowGuardTest extends TestCase
{
    private const CI = '.github/workflows/ci.yml';
    private const DISTRIBUTION = '.github/workflows/android-distribution.yml';
    private const DOCKERFILE = 'backend/Dockerfile';

    /** The CI runs on every push and on every pull request: the gate before a merge. */
    public function testCiRunsOnPushAndPullRequest(): void
    {
        $triggers = self::triggers(self::workflow(self::CI), self::CI);

        self::assertArrayHasKey('push', $triggers, 'ci.yml must run on push.');
        self::assertArrayHasKey('pull_request', $triggers, 'ci.yml must run on pull_request.');
    }

    /** The backend job must run the PostgreSQL tests on PHP 8.3 and fail when any of them is skipped. */
    public function testCiBackendJobRunsTheSuiteAgainstPostgres(): void
    {
        $job = self::job(self::workflow(self::CI), 'backend');

        self::assertSame('backend', $job['defaults']['run']['working-directory'] ?? null, 'backend job working-directory.');

        $image = $job['services']['postgres']['image'] ?? null;
        self::assertIsString($image, 'backend job must declare a postgres service with an image.');
        self::assertStringStartsWith('postgres:16', $image, 'postgres service image.');

        $phpSteps = self::stepsUsing($job, 'shivammathur/setup-php');
        self::assertNotSame([], $phpSteps, 'backend job must use shivammathur/setup-php.');
        self::assertSame('8.3', (string) ($phpSteps[0]['with']['php-version'] ?? ''), 'setup-php php-version.');

        $lines = self::runLines($job);
        $migrations = array_filter(
            $lines,
            static fn (string $line): bool => str_contains($line, 'doctrine:migrations:migrate') && str_contains($line, '--env=test'),
        );
        self::assertNotSame([], $migrations, 'backend job must run doctrine:migrations:migrate with --env=test.');
        self::assertContains(
            'vendor/bin/phpunit --fail-on-skipped',
            $lines,
            'backend job must run exactly "vendor/bin/phpunit --fail-on-skipped" (a skipped PostgreSQL test must fail the CI).',
        );
    }

    /** The mobile job is the only gate for the app code: install, typecheck, test, in that order. */
    public function testCiMobileJobInstallsTypechecksAndTestsInOrder(): void
    {
        $job = self::job(self::workflow(self::CI), 'mobile');

        self::assertSame('mobile', $job['defaults']['run']['working-directory'] ?? null, 'mobile job working-directory.');

        $lines = self::runLines($job);
        $previous = -1;
        foreach (['npm ci', 'npm run typecheck', 'npm test'] as $command) {
            $found = null;
            foreach ($lines as $position => $line) {
                if ($position > $previous && str_contains($line, $command)) {
                    $found = $position;
                    break;
                }
            }
            self::assertNotNull($found, sprintf('mobile job must run "%s" after the previous command.', $command));
            $previous = $found;
        }
    }

    /** A merge on main must never ship the app: the distribution is a manual dispatch and nothing else. */
    public function testAndroidDistributionOnlyRunsOnManualDispatch(): void
    {
        $triggers = self::triggers(self::workflow(self::DISTRIBUTION), self::DISTRIBUTION);

        self::assertSame(
            ['workflow_dispatch'],
            array_keys($triggers),
            'android-distribution.yml must only be triggered by workflow_dispatch (no push, pull_request or schedule).',
        );
    }

    /** CI and the production image must run the same PHP minor, or the CI proves nothing about what is deployed. */
    public function testCiPhpVersionMatchesTheDockerfile(): void
    {
        $job = self::job(self::workflow(self::CI), 'backend');
        $phpSteps = self::stepsUsing($job, 'shivammathur/setup-php');
        self::assertNotSame([], $phpSteps, 'backend job must use shivammathur/setup-php.');
        $ciVersion = (string) ($phpSteps[0]['with']['php-version'] ?? '');

        $dockerVersion = null;
        foreach (self::lines(self::read(self::DOCKERFILE)) as $line) {
            if (preg_match('/^\s*FROM\s+\S*frankenphp\S*-php(\d+\.\d+)/i', $line, $matches) === 1) {
                $dockerVersion = $matches[1];
                break;
            }
        }
        self::assertNotNull($dockerVersion, 'backend/Dockerfile must have a FROM line on a frankenphp image tagged -phpX.Y.');

        self::assertSame(
            $dockerVersion,
            $ciVersion,
            sprintf('PHP version differs: ci.yml uses "%s", backend/Dockerfile uses "%s".', $ciVersion, $dockerVersion),
        );
    }

    private static function read(string $relativePath): string
    {
        $path = dirname(__DIR__, 3) . '/' . $relativePath;
        self::assertFileExists($path, $relativePath . ' must exist.');

        $content = file_get_contents($path);
        self::assertIsString($content, $relativePath . ' must be readable.');

        return $content;
    }

    /** @return list<string> */
    private static function lines(string $text): array
    {
        $lines = preg_split('/\R/', $text);

        return $lines === false ? [] : $lines;
    }

    /** @return array<array-key, mixed> */
    private static function workflow(string $relativePath): array
    {
        $path = dirname(__DIR__, 3) . '/' . $relativePath;
        self::assertFileExists($path, $relativePath . ' must exist.');

        $parsed = Yaml::parseFile($path);
        self::assertIsArray($parsed, $relativePath . ' must parse to a mapping.');

        return $parsed;
    }

    /**
     * The "on" key comes out as the string 'on' or as a boolean key (true, then 1 in PHP),
     * depending on the YAML parser.
     *
     * @param array<array-key, mixed> $workflow
     *
     * @return array<array-key, mixed>
     */
    private static function triggers(array $workflow, string $name): array
    {
        foreach (['on', true, 1] as $key) {
            if (array_key_exists($key, $workflow)) {
                $triggers = $workflow[$key];

                if (is_string($triggers)) {
                    return [$triggers => null];
                }
                if (is_array($triggers) && array_is_list($triggers)) {
                    return array_fill_keys($triggers, null);
                }
                self::assertIsArray($triggers, sprintf('The "on" key of %s must be a mapping.', $name));

                return $triggers;
            }
        }

        self::fail(sprintf('%s has no "on" key (neither the string "on" nor a boolean key).', $name));
    }

    /**
     * @param array<array-key, mixed> $workflow
     *
     * @return array<array-key, mixed>
     */
    private static function job(array $workflow, string $name): array
    {
        $job = $workflow['jobs'][$name] ?? null;
        self::assertIsArray($job, sprintf('ci.yml must declare the "%s" job.', $name));

        return $job;
    }

    /**
     * @param array<array-key, mixed> $job
     *
     * @return list<array<array-key, mixed>>
     */
    private static function stepsUsing(array $job, string $action): array
    {
        $found = [];
        foreach ($job['steps'] ?? [] as $step) {
            if (is_array($step) && is_string($step['uses'] ?? null) && str_starts_with($step['uses'], $action)) {
                $found[] = $step;
            }
        }

        return $found;
    }

    /**
     * Every non-empty, trimmed line of every "run" in the job, in order.
     *
     * @param array<array-key, mixed> $job
     *
     * @return list<string>
     */
    private static function runLines(array $job): array
    {
        $lines = [];
        foreach ($job['steps'] ?? [] as $step) {
            if (!is_array($step) || !is_string($step['run'] ?? null)) {
                continue;
            }
            foreach (self::lines($step['run']) as $line) {
                $line = trim($line);
                if ($line !== '') {
                    $lines[] = $line;
                }
            }
        }

        return $lines;
    }
}
