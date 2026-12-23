<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use Psr\Log\LoggerInterface;

/**
 * Assemble, pour chaque tâche (`GenerationTask`), la suite de tentatives déclarée
 * par les variables d'environnement.
 *
 * Toutes sont des listes ordonnées, séparées par des virgules ; une valeur
 * unique se comporte exactement comme avant. `RECIPE_PROVIDER` enchaîne les
 * fournisseurs des recettes, `RECEIPT_PROVIDER` ceux des tickets (vide : les
 * mêmes que les recettes). Chez Gemini, `GEMINI_RECIPE_MODEL` et
 * `GEMINI_RECEIPT_MODEL` enchaînent les modèles de chaque tâche, et retombent sur
 * `GEMINI_MODEL` quand ils sont vides — et comme le palier gratuit de Gemini
 * compte ses quotas par modèle, un second modèle suffit à donner un secours qui
 * ne coûte rien.
 *
 * Un fournisseur sans clé est retiré de la liste plutôt que de la faire échouer :
 * nommer Claude en dernier recours ne doit rien casser tant que sa clé est absente.
 */
class RecipeGeneratorFactory
{
    public const PROVIDER_GEMINI = 'gemini';
    public const PROVIDER_CLAUDE = 'claude';

    public function __construct(
        private readonly GeminiRecipeGenerator $gemini,
        private readonly ClaudeRecipeGenerator $claude,
        private readonly LoggerInterface $logger,
        private readonly string $provider,
        private readonly string $receiptProvider = '',
        // Le budget et l'horloge de la chaîne ; les tentatives Gemini tiennent
        // les leurs de l'instance `$gemini` (les mêmes services, dans le conteneur).
        private readonly ?ModelTimeBudget $timeBudget = null,
        private readonly ?ChainClock $clock = null,
    ) {
    }

    /**
     * The same chain, declared by another variable — the receipts may go to
     * another provider than the recipes (a paid one, for the photos).
     */
    public function forProvider(string $provider): RecipeGeneratorInterface
    {
        return (new self(
            $this->gemini,
            $this->claude,
            $this->logger,
            $provider,
            timeBudget: $this->timeBudget,
            clock: $this->clock,
        ))->create();
    }

    /** La chaîne des recettes (compatibilité). */
    public function create(): RecipeGeneratorInterface
    {
        return $this->forTask(GenerationTask::Recipes);
    }

    /** La chaîne configurée de la tâche : ses tentatives dont la clé est présente. */
    public function forTask(GenerationTask $task): RecipeGeneratorInterface
    {
        $all = $this->attempts($task);
        $attempts = array_values(array_filter(
            $all,
            static fn (RecipeGeneratorInterface $generator): bool => $generator->isConfigured(),
        ));

        if ([] === $attempts) {
            // La première tentative de cette tâche, et non selected(), qui ne
            // lit que RECIPE_PROVIDER : les tickets peuvent aller ailleurs.
            $generator = $all[0];

            // Le message nomme la variable sans présumer d'où elle vient : en
            // développement c'est backend/.env.local, en production une variable
            // d'environnement de l'hébergeur.
            throw new RecipeGeneratorNotConfiguredException(sprintf(
                'Le générateur de recettes (%s) n\'est pas configuré : définissez la variable %s sur le serveur (backend/.env.local en développement, variables d\'environnement de l\'hébergeur en production).',
                $generator->label(),
                $generator->configurationHint(),
            ));
        }

        // Une seule tentative n'a rien à enchaîner : inutile de l'emballer.
        return 1 === \count($attempts)
            ? $attempts[0]
            : new FallbackRecipeGenerator($attempts, $this->logger, $this->timeBudget, $this->clock);
    }

    /**
     * La première tentative, configurée ou non.
     *
     * Séparé de `create()` pour la sonde de santé : elle a besoin de savoir si
     * la clé du fournisseur principal est présente, jamais de lever l'exception
     * que `create()` réserve à un usage réel (génération de recettes).
     */
    public function selected(): RecipeGeneratorInterface
    {
        return $this->expand($this->providers($this->provider)[0], GenerationTask::Recipes)[0];
    }

    /**
     * Toutes les tentatives de la tâche, dans l'ordre, clé présente ou non.
     *
     * @return non-empty-list<RecipeGeneratorInterface>
     */
    public function attempts(GenerationTask $task): array
    {
        $declared = GenerationTask::Receipts === $task && '' !== trim($this->receiptProvider)
            ? $this->receiptProvider
            : $this->provider;

        $attempts = [];

        foreach ($this->providers($declared) as $provider) {
            foreach ($this->expand($provider, $task) as $generator) {
                $attempts[] = $generator;
            }
        }

        return $attempts;
    }

    /**
     * Les tentatives que porte un fournisseur : une par modèle de la tâche chez
     * Gemini, chacune avec le niveau de réflexion de la tâche.
     *
     * @return non-empty-list<RecipeGeneratorInterface>
     */
    private function expand(string $provider, GenerationTask $task): array
    {
        return match ($provider) {
            self::PROVIDER_CLAUDE => [$this->claude],
            self::PROVIDER_GEMINI => array_map(
                fn (string $model): GeminiRecipeGenerator => $this->gemini
                    ->withModel($model)
                    ->withThinkingLevel($this->gemini->thinkingLevel($task)),
                $this->gemini->models($task),
            ),
            default => throw new RecipeGeneratorNotConfiguredException(sprintf(
                'Fournisseur de recettes « %s » inconnu. Valeurs acceptées : %s, %s.',
                $provider,
                self::PROVIDER_GEMINI,
                self::PROVIDER_CLAUDE,
            )),
        };
    }

    /**
     * Les fournisseurs déclarés, dédoublonnés, dans l'ordre.
     *
     * @return non-empty-list<string>
     */
    private function providers(string $declared): array
    {
        $providers = array_values(array_unique(array_filter(
            array_map(
                static fn (string $provider): string => strtolower(trim($provider)),
                explode(',', $declared),
            ),
            static fn (string $provider): bool => '' !== $provider,
        )));

        // Une valeur vide ne doit pas casser l'application : on retombe sur le gratuit.
        return [] !== $providers ? $providers : [self::PROVIDER_GEMINI];
    }
}
