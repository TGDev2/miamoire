<?php

declare(strict_types=1);

namespace App\Command;

use App\Exception\StockException;
use App\Service\Ai\ChainCheck\ChainCheckCases;
use App\Service\Ai\ChainCheck\JsonSchemaChecker;
use App\Service\Ai\Generator\ClaudeRecipeGenerator;
use App\Service\Ai\Generator\GeminiRecipeGenerator;
use App\Service\Ai\Generator\GenerationTask;
use App\Service\Ai\Generator\ModelCallFailure;
use App\Service\Ai\Generator\ModelFailure;
use App\Service\Ai\Generator\RecipeGeneratorFactory;
use App\Service\Ai\Generator\RecipeGeneratorInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Formatter\OutputFormatter;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/**
 * Essaie chaque modèle de chaque chaîne sur son cas d'essai et dit, modèle par
 * modèle : a répondu ou non, en combien de secondes, réponse conforme au schéma
 * ou non, cause exacte d'un refus. À lancer à chaque changement de modèle chez
 * Google.
 *
 * Le palier gratuit compte aussi les erreurs : une requête par tentative (plus
 * le seul rejeu sans niveau de réflexion que fait le générateur), l'une après
 * l'autre, sans jamais passer par FallbackRecipeGenerator.
 *
 *     php bin/console app:model-chain:check [--task=recipes|receipts]
 */
// La description se règle dans configure() : déclarée dans l'attribut, Symfony
// enveloppe la commande dans un LazyCommand, que le noyau renvoie à la place de
// cette classe.
#[AsCommand(name: 'app:model-chain:check')]
class ModelChainCheckCommand extends Command
{
    private const TITLES = [
        'recipes' => 'Recettes',
        'receipts' => 'Tickets',
    ];

    public function __construct(
        private readonly RecipeGeneratorFactory $generators,
        private readonly ChainCheckCases $cases,
        private readonly JsonSchemaChecker $checker,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this
            ->setDescription('Essaie chaque modèle de chaque chaîne sur un cas d\'essai et dit lequel répond.')
            ->addOption('task', null, InputOption::VALUE_REQUIRED, 'La chaîne à essayer : recipes ou receipts (les deux si absent)');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);

        $task = $input->getOption('task');
        $tasks = match (true) {
            null === $task, '' === $task => [GenerationTask::Recipes, GenerationTask::Receipts],
            'recipes' === $task => [GenerationTask::Recipes],
            'receipts' === $task => [GenerationTask::Receipts],
            default => null,
        };

        if (null === $tasks) {
            $io->error('--task attend recipes ou receipts.');

            return Command::INVALID;
        }

        $called = 0;
        $conforming = 0;

        foreach ($tasks as $generationTask) {
            $io->title(self::TITLES[$generationTask->value]);

            $case = GenerationTask::Recipes === $generationTask ? $this->cases->recipeCase() : $this->cases->receiptCase();
            $rows = [];

            foreach ($this->generators->attempts($generationTask) as $index => $attempt) {
                $row = [
                    (string) ($index + 1),
                    $this->provider($attempt),
                    $this->model($attempt),
                    $attempt instanceof GeminiRecipeGenerator ? ($attempt->selectedThinkingLevel() ?? '—') : '—',
                ];

                if (!$attempt->isConfigured()) {
                    $rows[] = $this->cells([...$row, 'non appelé', '—', '—', sprintf('variable %s vide', $attempt->configurationHint())]);

                    continue;
                }

                ++$called;
                $start = hrtime(true);

                try {
                    $text = $attempt->generate($case->systemPrompt, $case->userPayload, $case->schema, $case->images);
                    $seconds = $this->seconds($start);
                    $schema = $this->schemaVerdict($text, $case->schema);
                    if ('conforme' === $schema) {
                        ++$conforming;
                    }

                    $level = $attempt instanceof GeminiRecipeGenerator ? $attempt->selectedThinkingLevel() : null;
                    $cause = $attempt instanceof GeminiRecipeGenerator && $attempt->thinkingLevelRefused()
                        ? sprintf('%s : niveau de réflexion « %s » ignoré', ModelFailure::RejectedParameter->label(), $level ?? '—')
                        : '—';

                    $rows[] = $this->cells([...$row, 'a répondu', $seconds, $schema, $cause]);
                } catch (StockException $failure) {
                    $seconds = $this->seconds($start);
                    $cause = $failure instanceof ModelCallFailure
                        ? $failure->failure()->label().' — '.$failure->detail()
                        : $failure->getMessage();

                    $rows[] = $this->cells([...$row, 'refusé', $seconds, '—', $cause]);
                }
            }

            $io->table(['Rang', 'Fournisseur', 'Modèle', 'Réflexion', 'Résultat', 'Durée (s)', 'Schéma', 'Cause'], $rows);
        }

        $io->writeln(sprintf('Contrôle terminé : %d modèle(s) conforme(s) sur %d appelé(s).', $conforming, $called));

        return $called > 0 && $conforming === $called ? Command::SUCCESS : Command::FAILURE;
    }

    private function provider(RecipeGeneratorInterface $attempt): string
    {
        return $attempt instanceof ClaudeRecipeGenerator ? 'Anthropic Claude' : $attempt->label();
    }

    private function model(RecipeGeneratorInterface $attempt): string
    {
        return match (true) {
            $attempt instanceof GeminiRecipeGenerator => $attempt->models()[0],
            $attempt instanceof ClaudeRecipeGenerator => $attempt->model(),
            default => '—',
        };
    }

    /**
     * « conforme », ou « non conforme : » suivi de la première raison.
     *
     * @param array<string, mixed> $schema
     */
    private function schemaVerdict(string $text, array $schema): string
    {
        $json = trim($text);
        // Une clôture ```json … ``` autour du document est tolérée.
        if (1 === preg_match('/^```[a-zA-Z]*\s*(.*?)\s*```$/s', $json, $fence)) {
            $json = $fence[1];
        }

        try {
            $data = json_decode($json, true, 512, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return 'non conforme : JSON illisible';
        }

        $errors = $this->checker->check($data, $schema);

        return [] === $errors ? 'conforme' : 'non conforme : '.$errors[0];
    }

    private function seconds(int|float $start): string
    {
        return number_format((hrtime(true) - $start) / 1_000_000_000, 1, ',', ' ');
    }

    /**
     * Une cellule tient sur une ligne et n'est jamais lue comme une balise de
     * mise en forme (un détail de Google peut contenir des chevrons).
     *
     * @param list<string> $cells
     *
     * @return list<string>
     */
    private function cells(array $cells): array
    {
        return array_map(
            static fn (string $cell): string => OutputFormatter::escape(trim((string) preg_replace('/\s+/u', ' ', $cell))),
            $cells,
        );
    }
}
