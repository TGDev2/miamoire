<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Kernel;
use PHPUnit\Framework\TestCase;

/**
 * Symfony 7.2 no longer receives security fixes: the API runs on 7.4, from the
 * Composer constraints to the installed kernel, and the production php.ini
 * disables register_argc_argv for the web SAPI.
 */
final class SymfonyUpgradeTest extends TestCase
{
    /** Packages that carried "7.2.*" before the upgrade, with their section. */
    private const UPGRADED_PACKAGES = [
        'require' => [
            'symfony/console',
            'symfony/dotenv',
            'symfony/framework-bundle',
            'symfony/http-client',
            'symfony/lock',
            'symfony/property-access',
            'symfony/rate-limiter',
            'symfony/runtime',
            'symfony/serializer',
            'symfony/uid',
            'symfony/validator',
            'symfony/yaml',
        ],
        'require-dev' => [
            'symfony/browser-kit',
            'symfony/css-selector',
        ],
    ];

    /** Every line of docker/php.ini before the upgrade. */
    private const PHP_INI_LINES = [
        "; Réglages de production. Sans OPcache, chaque requête recompile l'application.",
        'opcache.enable = 1',
        'opcache.enable_cli = 0',
        'opcache.memory_consumption = 128',
        'opcache.max_accelerated_files = 20000',
        '; Le code ne change jamais dans une image : inutile de guetter les modifications.',
        'opcache.validate_timestamps = 0',
        'opcache.preload = /app/config/preload.php',
        'opcache.preload_user = root',
        '; Les erreurs vont au flux du conteneur, jamais dans la réponse HTTP.',
        'display_errors = Off',
        'log_errors = On',
        'error_log = /dev/stderr',
        'expose_php = Off',
        'memory_limit = 256M',
        '; Les appels au générateur de recettes peuvent être longs.',
        'max_execution_time = 120',
    ];

    public function testTheKernelRunsSymfony74(): void
    {
        self::assertStringStartsWith('7.4.', Kernel::VERSION, 'The installed Symfony kernel is not 7.4.');
    }

    public function testComposerJsonRequiresSymfony74(): void
    {
        $composer = $this->json('composer.json');

        self::assertSame(
            '7.4.*',
            $composer['extra']['symfony']['require'] ?? null,
            'extra.symfony.require does not pin Symfony 7.4.',
        );

        foreach (self::UPGRADED_PACKAGES as $section => $packages) {
            foreach ($packages as $package) {
                self::assertSame(
                    '7.4.*',
                    $composer[$section][$package] ?? null,
                    sprintf('%s.%s does not require 7.4.*.', $section, $package),
                );
            }
        }
    }

    public function testComposerJsonNoLongerRequiresSymfony72Anywhere(): void
    {
        $composer = $this->json('composer.json');

        foreach (['require', 'require-dev'] as $section) {
            self::assertIsArray($composer[$section] ?? null, sprintf('composer.json has no %s section.', $section));

            foreach ($composer[$section] as $package => $constraint) {
                self::assertNotSame(
                    '7.2.*',
                    $constraint,
                    sprintf('%s.%s still requires 7.2.*.', $section, $package),
                );
            }
        }
    }

    public function testComposerLockInstallsSymfony74(): void
    {
        $versions = $this->lockedSymfonyVersions();

        foreach ($versions as $package => $version) {
            if (str_starts_with($version, 'v7.')) {
                self::assertStringStartsWith(
                    'v7.4.',
                    $version,
                    sprintf('composer.lock still installs %s %s.', $package, $version),
                );
            }
        }

        foreach (['symfony/framework-bundle', 'symfony/http-kernel'] as $package) {
            self::assertArrayHasKey($package, $versions, sprintf('composer.lock does not install %s.', $package));
            self::assertStringStartsWith(
                'v7.4.',
                $versions[$package],
                sprintf('composer.lock installs %s %s, not 7.4.', $package, $versions[$package]),
            );
        }
    }

    public function testThePhpIniDisablesRegisterArgcArgvAndKeepsItsSettings(): void
    {
        $lines = array_map('trim', preg_split('/\R/', $this->file('docker/php.ini')) ?: []);

        foreach (self::PHP_INI_LINES as $line) {
            self::assertContains($line, $lines, sprintf('docker/php.ini lost the line "%s".', $line));
        }

        $disabled = array_filter(
            $lines,
            static fn (string $line): bool => 1 === preg_match('/^register_argc_argv\s*=\s*Off$/', $line),
        );
        self::assertNotSame([], $disabled, 'docker/php.ini does not set register_argc_argv = Off.');
    }

    /**
     * @return array<string, string> version of each symfony/* package, by name
     */
    private function lockedSymfonyVersions(): array
    {
        $lock = $this->json('composer.lock');
        $versions = [];

        foreach (['packages', 'packages-dev'] as $section) {
            self::assertIsArray($lock[$section] ?? null, sprintf('composer.lock has no %s section.', $section));

            foreach ($lock[$section] as $package) {
                if (str_starts_with($package['name'], 'symfony/')) {
                    $versions[$package['name']] = $package['version'];
                }
            }
        }

        return $versions;
    }

    /**
     * @return array<string, mixed>
     */
    private function json(string $relativePath): array
    {
        $decoded = json_decode($this->file($relativePath), true, 512, \JSON_THROW_ON_ERROR);
        self::assertIsArray($decoded);

        return $decoded;
    }

    private function file(string $relativePath): string
    {
        $path = __DIR__.'/../../'.$relativePath;
        self::assertFileExists($path);

        return (string) file_get_contents($path);
    }
}
