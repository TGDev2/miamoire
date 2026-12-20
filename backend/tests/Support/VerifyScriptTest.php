<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\TestCase;

/**
 * The single verification command (scripts/verify.cmd) is the gate every change
 * goes through: it must run the checks in order, stop at the first failure, and
 * keep the Windows line endings cmd needs. The script is only read, never run
 * (it would start PHPUnit inside PHPUnit).
 */
final class VerifyScriptTest extends TestCase
{
    private const SCRIPT = 'scripts/verify.cmd';
    private const ATTRIBUTES = '.gitattributes';

    /** Fast mode: PHPUnit without the integration tests, then the mobile typecheck and tests, in that order. */
    public function testDefaultModeRunsPhpunitWithoutIntegrationThenTypecheckThenMobileTests(): void
    {
        $lines = self::scriptLines();

        $fast = self::indexesOf($lines, static fn (string $l): bool => self::isPhpunitCall($l) && str_contains($l, '--exclude-filter Integration'));
        self::assertCount(1, $fast, 'verify.cmd must call phpunit.bat once with "--exclude-filter Integration" (fast mode).');

        $typecheck = self::indexesOf($lines, static fn (string $l): bool => 1 === preg_match('/^call\s+npm\s+run\s+typecheck$/i', $l));
        $tests = self::indexesOf($lines, static fn (string $l): bool => 1 === preg_match('/^call\s+npm\s+test$/i', $l));
        self::assertCount(1, $typecheck, 'verify.cmd must call "npm run typecheck" once.');
        self::assertCount(1, $tests, 'verify.cmd must call "npm test" once.');

        self::assertLessThan($typecheck[0], $fast[0], 'PHPUnit must run before the mobile typecheck.');
        self::assertLessThan($tests[0], $typecheck[0], 'The mobile typecheck must run before the mobile tests.');
    }

    /** The PHPUnit binary, its configuration and the mobile folder are resolved from the script location, never from the current folder. */
    public function testPathsAreBuiltFromTheScriptLocation(): void
    {
        $lines = self::scriptLines();
        $text = implode("\n", $lines);

        self::assertStringContainsString('%~dp0', $text, 'verify.cmd must build its paths from %~dp0.');

        $calls = array_filter($lines, static fn (string $l): bool => self::isPhpunitCall($l));
        self::assertNotSame([], $calls, 'verify.cmd must call phpunit.bat.');
        foreach ($calls as $call) {
            self::assertMatchesRegularExpression(
                '/"%[^%"]+%\\\\backend\\\\vendor\\\\bin\\\\phpunit\.bat"/i',
                $call,
                'phpunit.bat must be reached through a variable holding the repository root: ' . $call,
            );
            self::assertMatchesRegularExpression(
                '/-c\s+"%[^%"]+%\\\\backend\\\\phpunit\.dist\.xml"/i',
                $call,
                'The PHPUnit configuration must be backend\\phpunit.dist.xml under the repository root: ' . $call,
            );
        }

        self::assertMatchesRegularExpression(
            '/^pushd\s+"%[^%"]+%\\\\mobile"$/mi',
            $text,
            'The mobile checks must run from the mobile folder under the repository root.',
        );
    }

    /** Each of the three commands is called with "call" and followed by an errorlevel check that ends the script with exit code 1. */
    public function testEveryCommandIsFollowedByAnErrorCheckThatExitsWithOne(): void
    {
        $lines = self::scriptLines();

        $commands = self::indexesOf(
            $lines,
            static fn (string $l): bool => self::isPhpunitCall($l)
                || 1 === preg_match('/^call\s+npm\s+(run\s+typecheck|test)$/i', $l),
        );
        // Fast and full PHPUnit calls, typecheck, tests.
        self::assertCount(4, $commands, 'verify.cmd must call phpunit.bat (fast and full), "npm run typecheck" and "npm test", each with "call".');

        foreach ($commands as $index) {
            $next = $lines[$index + 1] ?? '';
            self::assertMatchesRegularExpression(
                '/^if\s+errorlevel\s+1\s+(exit\s+\/b\s+1|goto\s+\S+)$/i',
                $next,
                'The line after "' . $lines[$index] . '" must be an "if errorlevel 1" check.',
            );

            if (1 === preg_match('/goto\s+(\S+)$/i', $next, $m)) {
                self::assertSame(
                    1,
                    self::exitCodeReachedFromLabel($lines, ltrim($m[1], ':')),
                    'The failure label "' . $m[1] . '" must end the script with "exit /b 1".',
                );
            }
        }
    }

    /** The script only exits with 0 once the last check passed. */
    public function testExitsWithZeroOnlyAfterTheLastCheck(): void
    {
        $lines = self::scriptLines();

        $tests = self::indexesOf($lines, static fn (string $l): bool => 1 === preg_match('/^call\s+npm\s+test$/i', $l));
        $success = self::indexesOf($lines, static fn (string $l): bool => 1 === preg_match('/^exit\s+\/b\s+0$/i', $l));

        self::assertNotSame([], $tests, 'verify.cmd must call "npm test".');
        self::assertNotSame([], $success, 'verify.cmd must end with "exit /b 0".');
        self::assertGreaterThan($tests[0] + 1, $success[0], '"exit /b 0" must come after the "npm test" error check.');
        self::assertCount(1, $success, 'verify.cmd must have a single success exit.');
    }

    /** "full" (any case) runs the whole PHPUnit suite: no filter, and a skipped test does not fail the run. */
    public function testFullModeRunsTheWholeSuiteThenTheSameMobileChecks(): void
    {
        $lines = self::scriptLines();
        $text = implode("\n", $lines);

        self::assertMatchesRegularExpression(
            '/^if\s+\/i\s+"?%~1"?\s*==\s*"?full"?\s/mi',
            $text,
            'verify.cmd must test its first argument against "full" case-insensitively (if /i).',
        );

        $phpunit = self::indexesOf($lines, static fn (string $l): bool => self::isPhpunitCall($l));
        $whole = array_values(array_filter(
            $phpunit,
            static fn (int $i): bool => !str_contains($lines[$i], '--exclude-filter'),
        ));
        self::assertCount(1, $whole, 'verify.cmd must have one phpunit.bat call without "--exclude-filter" (full mode).');

        self::assertStringNotContainsString('--fail-on-skipped', $text, 'Full mode must not fail on skipped tests: integration tests skip when the test database is down.');

        $typecheck = self::indexesOf($lines, static fn (string $l): bool => 1 === preg_match('/^call\s+npm\s+run\s+typecheck$/i', $l));
        self::assertNotSame([], $typecheck, 'verify.cmd must call "npm run typecheck".');
        self::assertLessThan($typecheck[0], $whole[0], 'In full mode the mobile checks must come after PHPUnit.');
    }

    /** .gitattributes forces CRLF on batch files, otherwise cmd misreads labels and blocks. */
    public function testGitattributesForcesCrlfOnBatchFiles(): void
    {
        $path = self::root() . '/' . self::ATTRIBUTES;
        self::assertFileExists($path, '.gitattributes must exist at the repository root.');

        $lines = array_map('trim', self::splitLines((string) file_get_contents($path)));

        self::assertNotEmpty(
            array_filter($lines, static fn (string $l): bool => 1 === preg_match('/^\*\.cmd\s+text\s+eol=crlf$/', $l)),
            '.gitattributes must contain "*.cmd text eol=crlf".',
        );
        self::assertNotEmpty(
            array_filter($lines, static fn (string $l): bool => 1 === preg_match('/^\*\.bat\s+text\s+eol=crlf$/', $l)),
            '.gitattributes must contain "*.bat text eol=crlf".',
        );
    }

    /** The script itself is stored with CRLF line endings in the working tree. */
    public function testScriptUsesCrlfLineEndings(): void
    {
        $raw = self::read(self::SCRIPT);

        self::assertStringContainsString("\r\n", $raw, 'verify.cmd must use CRLF line endings.');
        self::assertSame(0, preg_match('/(?<!\r)\n/', $raw), 'verify.cmd must not contain a bare LF.');
    }

    private static function root(): string
    {
        return dirname(__DIR__, 3);
    }

    private static function read(string $relative): string
    {
        $path = self::root() . '/' . $relative;
        self::assertFileExists($path, $relative . ' must exist.');

        return (string) file_get_contents($path);
    }

    /**
     * Script lines without line endings, blank lines and "rem" comments; labels are kept.
     *
     * @return list<string>
     */
    private static function scriptLines(): array
    {
        $lines = [];
        foreach (self::splitLines(self::read(self::SCRIPT)) as $line) {
            $line = trim($line);
            if ('' === $line || 1 === preg_match('/^(rem\b|::)/i', $line)) {
                continue;
            }
            $lines[] = $line;
        }

        return $lines;
    }

    /** @return list<string> */
    private static function splitLines(string $text): array
    {
        return preg_split('/\R/', $text) ?: [];
    }

    private static function isPhpunitCall(string $line): bool
    {
        return 1 === preg_match('/^call\s+.*phpunit\.bat/i', $line);
    }

    /**
     * @param list<string>             $lines
     * @param callable(string): bool   $match
     *
     * @return list<int>
     */
    private static function indexesOf(array $lines, callable $match): array
    {
        $found = [];
        foreach ($lines as $index => $line) {
            if ($match($line)) {
                $found[] = $index;
            }
        }

        return $found;
    }

    /** Exit code of the first "exit /b N" found after the label, or -1 when there is none. */
    private static function exitCodeReachedFromLabel(array $lines, string $label): int
    {
        $start = null;
        foreach ($lines as $index => $line) {
            if (0 === strcasecmp($line, ':' . $label)) {
                $start = $index;
                break;
            }
        }
        if (null === $start) {
            return -1;
        }

        for ($i = $start + 1, $count = count($lines); $i < $count; ++$i) {
            if (1 === preg_match('/^exit\s+\/b\s+(\d+)$/i', $lines[$i], $m)) {
                return (int) $m[1];
            }
        }

        return -1;
    }
}
