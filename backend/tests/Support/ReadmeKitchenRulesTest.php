<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Enum\SpiceLevel;
use App\Service\Ai\RecipeSchema;
use PHPUnit\Framework\TestCase;

/**
 * The README is the reference of every rule: the kitchen work (recipe format v2,
 * timers, timeline, spices, compatibility) must be written there, and what it
 * cites must be what the code declares.
 *
 * Only the README, `mobile/app.json` and the constants of `RecipeSchema` and
 * `SpiceLevel` are read. Sentences are looked up by their meaning (accents and
 * case ignored, section by section), not by an exact wording.
 */
final class ReadmeKitchenRulesTest extends TestCase
{
    /** The fields of a step that the v2 format adds to its text. */
    private const STEP_FIELDS = ['minutes', 'attention', 'after', 'equipment', 'ovenTemperature'];

    /** The measures of a spice dose, as the README words them. */
    private const DOSE_UNITS = ['pincée', 'cuillère à café', 'cuillère à soupe'];

    public function testTheHelpersRecognizeWhatTheReadmeAlreadySays(): void
    {
        $sections = $this->sections();

        $archiving = array_values(array_filter(
            $sections,
            fn (string $section): bool => str_contains($this->normalize($section), 'archiver plutot que supprimer'),
        ));
        self::assertNotSame([], $archiving, 'The section lookup must find an existing README section.');

        $spicesDoses = array_values(array_filter(
            $sections,
            fn (string $section): bool => $this->mentions($section, 'cuillère à café') && $this->mentions($section, 'pincée'),
        ));
        self::assertNotSame([], $spicesDoses, 'The accent-insensitive lookup must find the existing dose table.');
    }

    public function testTheCodeStillDeclaresTheEnumerationsTheReadmeMustCite(): void
    {
        self::assertNotSame([], RecipeSchema::MEASURES);
        self::assertNotSame([], RecipeSchema::TECHNIQUES);
        self::assertNotSame([], SpiceLevel::cases());
        self::assertNotSame([], $this->exactAlarmPermissions());
    }

    // --- Recipe format v2 -------------------------------------------------------------

    public function testTheReadmeNamesTheV2RecipeDocument(): void
    {
        $readme = $this->readme();

        self::assertTrue($this->cites($readme, 'stepDetails'), 'README must cite `stepDetails`.');
        self::assertTrue($this->cites($readme, 'spices'), 'README must cite `spices`.');
        self::assertSame(
            1,
            preg_match('/schemaversion.{0,60}\b2\b/u', $this->normalize($readme)),
            'README must say that the v2 format is `schemaVersion` 2.',
        );
    }

    public function testTheReadmeCitesEveryFieldOfAStep(): void
    {
        $readme = $this->readme();

        foreach (self::STEP_FIELDS as $field) {
            self::assertTrue($this->cites($readme, $field), sprintf('README must cite the step field `%s`.', $field));
        }
    }

    public function testTheReadmeCitesEveryMeasureOfASpiceDose(): void
    {
        $readme = $this->readme();

        foreach (RecipeSchema::MEASURES as $measure) {
            self::assertTrue($this->cites($readme, $measure), sprintf('README must cite the `measure` value `%s`.', $measure));
        }
    }

    public function testTheReadmeCitesEveryTechniqueOfASpice(): void
    {
        $readme = $this->readme();

        foreach (RecipeSchema::TECHNIQUES as $technique) {
            self::assertTrue($this->cites($readme, $technique), sprintf('README must cite the `technique` value `%s`.', $technique));
        }
    }

    // --- Timers -----------------------------------------------------------------------

    public function testTheReadmeDescribesTheTimerNotifications(): void
    {
        $readme = $this->readme();

        self::assertTrue($this->cites($readme, 'timer:'), 'README must cite the `timer:` identifier prefix.');
        self::assertSame(
            1,
            preg_match('/(canal.{0,80}`timer`|`timer`.{0,80}canal)/u', $this->normalize($readme)),
            'README must name the notification channel `timer`.',
        );
    }

    public function testTheReadmeNamesTheExactAlarmPermissionOfTheApp(): void
    {
        $readme = $this->readme();
        $declared = $this->exactAlarmPermissions();

        $cited = array_values(array_filter(
            $declared,
            static fn (string $permission): bool => str_contains($readme, $permission)
                || str_contains($readme, substr($permission, (int) strrpos($permission, '.') + 1)),
        ));
        self::assertNotSame([], $cited, 'README must name the exact alarm permission declared in mobile/app.json ('.implode(', ', $declared).').');

        preg_match_all('/\b(?:android\.permission\.)?([A-Z_]*EXACT_ALARM)\b/', $readme, $matches);
        $shortNames = array_map(static fn (string $permission): string => substr($permission, (int) strrpos($permission, '.') + 1), $declared);
        foreach (array_unique($matches[1]) as $name) {
            self::assertContains($name, $shortNames, sprintf('README cites the permission %s, which mobile/app.json does not declare.', $name));
        }
    }

    public function testTheReadmeSaysWhatHappensWhenANotificationPermissionIsRefused(): void
    {
        $found = array_filter(
            $this->sections(),
            fn (string $section): bool => $this->mentions($section, 'minuteur')
                && 1 === preg_match('/refus/u', $this->normalize($section))
                && 1 === preg_match('/notification|autorisation|permission/u', $this->normalize($section))
                && 1 === preg_match('/ecran|visible|reste|continue|utilisable|sonn/u', $this->normalize($section)),
        );

        self::assertNotSame([], $found, 'README must say what the timers do when an authorization is refused.');
    }

    // --- The timeline -----------------------------------------------------------------

    public function testTheReadmeDescribesTheTimelineRules(): void
    {
        $text = $this->normalize(implode("\n\n", array_filter(
            $this->sections(),
            fn (string $section): bool => $this->mentions($section, 'frise'),
        )));
        self::assertNotSame('', $text, 'README must have a section about the timeline ("frise").');

        $rules = [
            'one cook at a time' => '/(un|le) seul cuisinier|seul cuisinier|une seule personne|cuisinier unique/u',
            'passive steps run in parallel' => '/passiv.{0,160}(parallele|en meme temps|pendant|chevauch|simultan)|(parallele|en meme temps|pendant|chevauch|simultan).{0,160}passiv/u',
            'dependencies' => '/dependan|depend/u',
            'the oven' => '/four.{0,160}(temperature|partag|occup|une seule|meme)|(temperature|partag|occup).{0,160}four/u',
            'synchronization' => '/synchronis|finiss\w+ (ensemble|avec le plat)|pret\w* en meme temps|au plus tard/u',
            'a recipe without structure' => '/sans structure|ordre ecrit|ordre des etapes|sans `?stepdetails/u',
        ];

        foreach ($rules as $rule => $pattern) {
            self::assertSame(1, preg_match($pattern, $text), sprintf('README must describe the timeline rule: %s.', $rule));
        }
    }

    // --- Spices -----------------------------------------------------------------------

    public function testTheReadmeListsEverySpiceLevelLabel(): void
    {
        $labels = array_map(static fn (SpiceLevel $level): string => $level->label(), SpiceLevel::cases());

        $found = array_filter(
            $this->sections(),
            function (string $section) use ($labels): bool {
                if (!$this->mentions($section, 'épice')) {
                    return false;
                }
                foreach ($labels as $label) {
                    if (!$this->mentions($section, $label)) {
                        return false;
                    }
                }

                return true;
            },
        );

        self::assertNotSame([], $found, 'One README section about spices must list every level label: '.implode(', ', $labels).'.');
    }

    public function testTheReadmeGivesTheSpiceDoseTable(): void
    {
        $readme = $this->readme();

        foreach (self::DOSE_UNITS as $unit) {
            $found = array_filter(
                $this->blocks(),
                fn (string $block): bool => 1 === preg_match('/'.preg_quote($this->normalize($unit), '/').'.{0,40}\d/u', $this->normalize($block)),
            );
            self::assertNotSame([], $found, sprintf('The dose table must give a quantity for "%s".', $unit));
        }

        self::assertSame(
            1,
            preg_match('/(pot.{0,100}\b40 ?g\b|\b40 ?g\b.{0,100}pot)/u', $this->normalize($readme)),
            'The dose table must say what a pot counted by the piece weighs (40 g).',
        );
    }

    public function testTheReadmeSaysASpiceNeverBlocksUntilThePotIsEmpty(): void
    {
        $found = array_filter(
            $this->sections(),
            fn (string $section): bool => $this->mentions($section, 'épice')
                && 1 === preg_match('/(ne bloque jamais|jamais bloquant|jamais un manque|ne bloque pas)/u', $this->normalize($section))
                && 1 === preg_match('/pot (n\'est pas|est) (pas )?vide|tant que le pot|pot vide|vide/u', $this->normalize($section)),
        );

        self::assertNotSame([], $found, 'README must say that a spice never blocks while the pot is not empty.');
    }

    public function testTheReadmeCitesTheSpiceShelfAndTheSpiceAdvice(): void
    {
        $readme = $this->readme();

        self::assertTrue($this->cites($readme, 'spiceShelf'), 'README must cite `spiceShelf`.');
        self::assertTrue($this->cites($readme, 'spiceAdvice'), 'README must cite `spiceAdvice`.');
    }

    // --- Compatibility ----------------------------------------------------------------

    public function testTheReadmeSaysStepsStaysAListOfTexts(): void
    {
        $found = array_filter(
            $this->blocks(),
            fn (string $block): bool => $this->cites($block, 'steps')
                && 1 === preg_match('/(liste|tableau)/u', $this->normalize($block))
                && 1 === preg_match('/texte|chaine/u', $this->normalize($block))
                && $this->mentions($block, 'stepDetails'),
        );

        self::assertNotSame([], $found, 'README must say that `steps` stays a list of texts next to `stepDetails`.');
    }

    public function testTheReadmeSaysAV1RecipeIsNeverRewritten(): void
    {
        $found = array_filter(
            $this->blocks(),
            fn (string $block): bool => 1 === preg_match('/\bv1\b/u', $this->normalize($block))
                && 1 === preg_match('/(jamais|ne [a-z]+ pas|n\'est pas).{0,80}(reecri|modifi|converti|migr|transform)|(reecri|modifi|converti|migr).{0,80}jamais/u', $this->normalize($block)),
        );

        self::assertNotSame([], $found, 'README must say that a v1 recipe is never rewritten.');
    }

    public function testTheReadmeSaysAnOldImportBlockStillImports(): void
    {
        $found = array_filter(
            $this->blocks(),
            fn (string $block): bool => 1 === preg_match('/ancien(ne)? (bloc|format|export)/u', $this->normalize($block))
                && 1 === preg_match('/import/u', $this->normalize($block))
                && 1 === preg_match('/s\'importe|est importe|reste importable|importable|accepte|toujours|encore/u', $this->normalize($block)),
        );

        self::assertNotSame([], $found, 'README must say that an old import block still imports.');
    }

    public function testTheReadmeSaysWhatAPhoneLeftOnTheOldVersionSees(): void
    {
        $found = array_filter(
            $this->sections(),
            function (string $section): bool {
                $text = $this->normalize($section);

                return 1 === preg_match('/ancienne version|ancien telephone|ancienne application|telephone reste/u', $text)
                    && 1 === preg_match('/minuteur|frise/u', $text)
                    && 1 === preg_match('/ignor|ne casse|comme avant|fonctionne|marche/u', $text);
            },
        );

        self::assertNotSame([], $found, 'README must say what a phone left on the old version sees (no timer, no timeline, nothing breaks).');
    }

    // --- Helpers ----------------------------------------------------------------------

    private function readme(): string
    {
        return $this->file('README.md');
    }

    /** True when the README names the identifier between backticks or JSON quotes. */
    private function cites(string $content, string $identifier): bool
    {
        return 1 === preg_match('/[`"]'.preg_quote($identifier, '/').'[`"]/u', $content);
    }

    /** Accent, case and non-breaking-space insensitive lookup. */
    private function mentions(string $content, string $phrase): bool
    {
        return str_contains($this->normalize($content), $this->normalize($phrase));
    }

    private function normalize(string $text): string
    {
        $text = preg_replace('/[\x{00A0}\x{202F}\x{2009}]/u', ' ', $text) ?? $text;
        $text = str_replace(["\u{2019}", "\u{2018}"], "'", $text);
        $text = preg_replace('/\s+/u', ' ', $text) ?? $text;

        return strtr(mb_strtolower($text), [
            'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e', 'à' => 'a', 'â' => 'a', 'ä' => 'a',
            'î' => 'i', 'ï' => 'i', 'ô' => 'o', 'ö' => 'o', 'ù' => 'u', 'û' => 'u', 'ü' => 'u',
            'ç' => 'c', 'œ' => 'oe',
        ]);
    }

    /** @return list<string> the README cut at each heading */
    private function sections(): array
    {
        $parts = preg_split('/^(?=#{1,6} )/mu', $this->readme()) ?: [];

        return array_values(array_filter($parts, static fn (string $part): bool => '' !== trim($part)));
    }

    /** @return list<string> the README cut at each blank line */
    private function blocks(): array
    {
        $parts = preg_split('/\R\s*\R/u', $this->readme()) ?: [];

        return array_values(array_filter($parts, static fn (string $part): bool => '' !== trim($part)));
    }

    /** @return list<string> the exact-alarm permissions that mobile/app.json declares */
    private function exactAlarmPermissions(): array
    {
        $app = json_decode($this->file('mobile/app.json'), true, 512, JSON_THROW_ON_ERROR);
        self::assertIsArray($app);
        $permissions = $app['expo']['android']['permissions'] ?? [];
        self::assertIsArray($permissions);

        return array_values(array_filter(
            $permissions,
            static fn (mixed $permission): bool => is_string($permission) && str_contains($permission, 'EXACT_ALARM'),
        ));
    }

    private function file(string $relativePath): string
    {
        $content = file_get_contents(dirname(__DIR__, 3).'/'.$relativePath);
        self::assertIsString($content, $relativePath);

        return $content;
    }
}
