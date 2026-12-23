<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use Psr\Log\LoggerInterface;

/**
 * Une suite ordonnée de tentatives, essayées jusqu'à la première qui répond.
 *
 * Le palier gratuit de Gemini compte ses quotas par projet ET par modèle — le
 * 429 le dit dans son propre corps (`GenerateRequestsPerDayPerProjectPerModel`).
 * Un modèle épuisé n'épuise donc pas le suivant : le secours ne coûte rien, il
 * suffisait de le brancher.
 *
 * La chaîne n'avance que sur `RecipeGeneratorUnavailableException`, dont un
 * modèle inconnu ou retiré fait partie : un retrait sans préavis ne doit pas
 * couper l'onglet Cuisiner. Une clé invalide ou une requête refusée arrête
 * tout, et c'est voulu : les rejouer ailleurs ne ferait que retarder le seul
 * message qui aide l'utilisateur.
 *
 * La chaîne a un budget de temps total (`ModelTimeBudget::chainSeconds()`).
 * La dernière tentative reçoit tout le temps qui reste, jamais moins que
 * `attemptSeconds()`. La première tentative part toujours ; une suivante ne part que si elle peut
 * finir dans le budget : temps écoulé + `attemptSeconds()` ≤ `chainSeconds()`.
 * Chaque tentative Gemini étant bornée, la chaîne rend la
 * main en au plus `chainSeconds()` (90 s par défaut), sous les 120 s du serveur
 * et du client mobile — l'incident du 19/12/2026 finissait en erreur fatale.
 *
 * Limite : Claude suit la même règle de départ, mais la durée d'un appel Claude
 * n'est pas bornée par le code — le SDK Anthropic n'applique aucun délai à un
 * appel (`RequestOptions`, « advisory only »). La garantie de durée ne vaut
 * donc que pour Gemini ; Claude est éteint par défaut.
 */
class FallbackRecipeGenerator implements RecipeGeneratorInterface
{
    // Le seul recours qui existe vraiment quand plus rien ne génère : autant le
    // nommer. Sans dire où : l'application installée peut être d'une autre version.
    private const SAVED_RECIPES_HINT = 'Vos recettes enregistrées restent accessibles.';

    // Les arrondis des flottants ne doivent pas refuser une tentative qui
    // tombe pile sur le budget (45 + 45 = 90).
    private const EPSILON = 1e-6;

    private readonly ModelTimeBudget $timeBudget;

    private readonly ChainClock $clock;

    /** @param non-empty-list<RecipeGeneratorInterface> $generators */
    public function __construct(
        private readonly array $generators,
        private readonly LoggerInterface $logger,
        ?ModelTimeBudget $timeBudget = null,
        ?ChainClock $clock = null,
    ) {
        $this->timeBudget = $timeBudget ?? new ModelTimeBudget();
        $this->clock = $clock ?? new SystemChainClock();
    }

    public function isConfigured(): bool
    {
        return $this->first()->isConfigured();
    }

    public function label(): string
    {
        return $this->first()->label();
    }

    public function configurationHint(): string
    {
        return $this->first()->configurationHint();
    }

    public function generate(string $systemPrompt, string $userPayload, array $schema, array $images = []): string
    {
        $attempts = \count($this->generators);
        $last = null;
        $tried = 0;
        $start = $this->clock->now();

        foreach ($this->generators as $index => $generator) {
            if ($tried > 0) {
                $elapsed = $this->clock->now() - $start;

                if ($elapsed + $this->timeBudget->attemptSeconds() > $this->timeBudget->chainSeconds() + self::EPSILON) {
                    $this->logger->warning('Budget de temps de la chaîne épuisé, tentatives suivantes abandonnées', [
                        'elapsed' => $elapsed,
                        'budget' => $this->timeBudget->chainSeconds(),
                        'attempt_timeout' => $this->timeBudget->attemptSeconds(),
                        'skipped' => $attempts - $tried,
                    ]);

                    break;
                }
            }

            ++$tried;

            // Nobody comes after the last attempt: the time the others did not use
            // is hers. A first model that refuses in ten seconds used to leave the
            // second one 45 s, when it needs a little more on a full household, and
            // 35 s of the budget unspent.
            if ($index === array_key_last($this->generators) && $generator instanceof TimeBoundGenerator) {
                $generator = $generator->withAttemptSeconds(max(
                    $this->timeBudget->attemptSeconds(),
                    $this->timeBudget->chainSeconds() - ($this->clock->now() - $start),
                ));
            }

            try {
                return $generator->generate($systemPrompt, $userPayload, $schema, $images);
            } catch (RecipeGeneratorUnavailableException $exception) {
                $last = $exception;

                $this->logger->warning('Tentative de génération indisponible, passage à la suivante', [
                    'attempt' => $index + 1,
                    'attempts' => $attempts,
                    'provider' => $generator->label(),
                    'error' => $exception->getMessage(),
                ]);
            }
        }

        $fallbacks = $tried - 1;
        $skipped = $attempts - $tried;

        $summary = match (true) {
            0 === $fallbacks => '',
            1 === $fallbacks => ' L\'option de secours a échoué elle aussi.',
            default => sprintf(' Les %d options de secours ont échoué elles aussi.', $fallbacks),
        };

        $timeUp = match (true) {
            0 === $skipped => '',
            1 === $skipped => ' Le temps de réponse est écoulé avant l\'option de secours suivante.',
            default => sprintf(' Le temps de réponse est écoulé avant les %d options de secours suivantes.', $skipped),
        };

        // `$last` ne peut pas être nul : la première tentative part toujours,
        // donc soit une tentative a rendu un texte, soit elle a levé cette exception.
        throw new RecipeGeneratorUnavailableException(
            sprintf('%s%s%s %s', $last?->getMessage(), $summary, $timeUp, self::SAVED_RECIPES_HINT),
            previous: $last,
        );
    }

    private function first(): RecipeGeneratorInterface
    {
        return $this->generators[array_key_first($this->generators)];
    }
}
