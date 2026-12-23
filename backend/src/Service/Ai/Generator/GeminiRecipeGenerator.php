<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use Psr\Log\LoggerInterface;
use Symfony\Contracts\HttpClient\Exception\ExceptionInterface;
use Symfony\Contracts\HttpClient\Exception\TimeoutExceptionInterface;
use Symfony\Contracts\HttpClient\HttpClientInterface;

/**
 * Google Gemini — palier gratuit, sans carte bancaire.
 *
 * L'endpoint « interactions » accepte un schéma JSON standard : le même
 * RecipeSchema sert donc aux deux fournisseurs, sans conversion.
 *
 * `GEMINI_MODEL` accepte plusieurs modèles séparés par des virgules. Une seule
 * valeur se comporte comme avant ; plusieurs deviennent autant de tentatives,
 * assemblées par `RecipeGeneratorFactory` et parcourues par
 * `FallbackRecipeGenerator`. Chaque instance, elle, n'interroge qu'un modèle.
 *
 * Chaque tâche (`GenerationTask`) peut avoir sa propre liste
 * (`GEMINI_RECIPE_MODEL`, `GEMINI_RECEIPT_MODEL`) et son niveau de réflexion
 * (`GEMINI_RECIPE_THINKING`, `GEMINI_RECEIPT_THINKING`). Une liste de tâche vide
 * retombe sur `GEMINI_MODEL` ; un niveau vide n'envoie rien, le modèle garde
 * alors son réglage par défaut.
 */
class GeminiRecipeGenerator implements TimeBoundGenerator
{
    private const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

    /** `generation_config.thinking_level` de l'Interactions API, en minuscules. */
    private const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh'];

    /** Le niveau envoyé par generate() ; null : aucun, le modèle garde son défaut. */
    private ?string $thinkingLevel = null;

    private bool $thinkingLevelRefused = false;

    /** Null: the duration of the settings. */
    private ?float $attemptSeconds = null;

    /** Le délai d'une tentative, partagé par ses requêtes (la rejouée comprise). */
    private readonly ModelTimeBudget $timeBudget;

    private readonly ChainClock $clock;

    public function __construct(
        private readonly HttpClientInterface $httpClient,
        private readonly LoggerInterface $logger,
        private readonly string $apiKey,
        private readonly string $model,
        private readonly string $recipeModel = '',
        private readonly string $receiptModel = '',
        private readonly string $recipeThinking = '',
        private readonly string $receiptThinking = '',
        ?ModelTimeBudget $timeBudget = null,
        ?ChainClock $clock = null,
    ) {
        $this->timeBudget = $timeBudget ?? new ModelTimeBudget();
        $this->clock = $clock ?? new SystemChainClock();
    }

    public function isConfigured(): bool
    {
        return '' !== trim($this->apiKey);
    }

    public function label(): string
    {
        return 'Google Gemini';
    }

    public function configurationHint(): string
    {
        return 'GEMINI_API_KEY';
    }

    /**
     * Les modèles déclarés pour la tâche, dans l'ordre : le premier est le
     * principal. Une liste de tâche vide retombe sur GEMINI_MODEL.
     *
     * @return non-empty-list<string>
     */
    public function models(GenerationTask $task = GenerationTask::Recipes): array
    {
        $taskModels = self::parseModels(match ($task) {
            GenerationTask::Recipes => $this->recipeModel,
            GenerationTask::Receipts => $this->receiptModel,
        });

        if ([] !== $taskModels) {
            return $taskModels;
        }

        $models = self::parseModels($this->model);

        // Une valeur vide reste envoyée telle quelle : Gemini répond alors un 400
        // qui nomme le problème, ce qu'une liste vide ne saurait pas faire.
        return [] !== $models ? $models : [trim($this->model)];
    }

    /**
     * Le niveau de réflexion déclaré pour la tâche, normalisé ; null quand il
     * est vide ou inconnu (une valeur inconnue est signalée, jamais envoyée).
     */
    public function thinkingLevel(GenerationTask $task): ?string
    {
        [$variable, $value] = match ($task) {
            GenerationTask::Recipes => ['GEMINI_RECIPE_THINKING', $this->recipeThinking],
            GenerationTask::Receipts => ['GEMINI_RECEIPT_THINKING', $this->receiptThinking],
        };

        $level = strtolower(trim($value));

        if ('' === $level) {
            return null;
        }

        if (!\in_array($level, self::THINKING_LEVELS, true)) {
            $this->logger->warning('Niveau de réflexion Gemini inconnu, ignoré', [
                'variable' => $variable,
                'value' => $value,
            ]);

            return null;
        }

        return $level;
    }

    /** La même configuration, qui enverra ce niveau de réflexion (null : aucun). */
    public function withThinkingLevel(?string $level): self
    {
        $clone = clone $this;
        $clone->thinkingLevel = $level;
        $clone->thinkingLevelRefused = false;

        return $clone;
    }

    /** Le niveau de réflexion que generate() enverra, choisi par withThinkingLevel() ; null : aucun. */
    public function selectedThinkingLevel(): ?string
    {
        return $this->thinkingLevel;
    }

    /** Vrai si le dernier generate() a dû rejouer sa requête sans niveau de réflexion. */
    public function thinkingLevelRefused(): bool
    {
        return $this->thinkingLevelRefused;
    }

    public function withAttemptSeconds(float $seconds): self
    {
        $clone = clone $this;
        $clone->attemptSeconds = $seconds;

        return $clone;
    }

    private function attemptSeconds(): float
    {
        return $this->attemptSeconds ?? $this->timeBudget->attemptSeconds();
    }

    /** La même configuration, restreinte à un seul modèle, quelle que soit la tâche. */
    public function withModel(string $model): self
    {
        $narrowed = new self(
            $this->httpClient,
            $this->logger,
            $this->apiKey,
            $model,
            '',
            '',
            $this->recipeThinking,
            $this->receiptThinking,
            $this->timeBudget,
            $this->clock,
        );
        $narrowed->thinkingLevel = $this->thinkingLevel;
        $narrowed->attemptSeconds = $this->attemptSeconds;

        return $narrowed;
    }

    public function generate(string $systemPrompt, string $userPayload, array $schema, array $images = []): string
    {
        $this->thinkingLevelRefused = false;
        // Une seule échéance pour toute la tentative : la requête rejouée sans
        // niveau de réflexion n'a que le temps qui reste.
        $deadline = $this->clock->now() + $this->attemptSeconds();
        $model = $this->models()[0];

        // A bare string stays a bare string; photos turn the input into parts,
        // the text first, then each image inline (the request must stay under
        // 20 MB, which three phone photos do).
        $input = [] === $images
            ? $userPayload
            : [
                ['type' => 'text', 'text' => $userPayload],
                ...array_map(
                    static fn (array $image): array => [
                        'type' => 'image',
                        'data' => $image['data'],
                        'mime_type' => $image['mediaType'],
                    ],
                    $images,
                ),
            ];

        $body = [
            'model' => $model,
            'system_instruction' => $systemPrompt,
            'input' => $input,
            'response_format' => [
                'type' => 'text',
                'mime_type' => 'application/json',
                'schema' => $schema,
            ],
        ];

        // Certains modèles n'ont pas de réflexion réglable : sans niveau choisi,
        // le paramètre n'est pas envoyé du tout.
        if (null !== $this->thinkingLevel) {
            $body['generation_config'] = ['thinking_level' => $this->thinkingLevel];
        }

        [$status, $payload] = $this->send($body, $deadline);

        // Un niveau que ce modèle ne prend pas en charge « provoque une erreur » :
        // on rejoue une fois la même requête sans lui plutôt que de perdre un
        // modèle qui sait répondre.
        if (400 === $status && null !== $this->thinkingLevel) {
            $this->logger->warning('Niveau de réflexion refusé par Gemini', [
                'model' => $model,
                'thinking_level' => $this->thinkingLevel,
            ]);
            $this->thinkingLevelRefused = true;

            unset($body['generation_config']);
            [$status, $payload] = $this->send($body, $deadline);
        }

        if ($status >= 400) {
            $error = is_array($payload['error'] ?? null) ? $payload['error'] : [];
            $message = is_string($error['message'] ?? null) ? $error['message'] : 'erreur inconnue';
            $errorStatus = is_string($error['status'] ?? null) ? $error['status'] : '';
            $detail = sprintf(
                'HTTP %d%s : %s',
                $status,
                '' !== $errorStatus ? ' '.$errorStatus : '',
                mb_substr($message, 0, 200),
            );

            $this->logger->error('Gemini a refusé la requête', [
                'model' => $model,
                'status' => $status,
                'body' => $payload,
            ]);

            $unknownModel = 404 === $status
                || 'NOT_FOUND' === $errorStatus
                || (400 === $status && false !== stripos($message, 'not found'));

            if ($unknownModel && 429 !== $status) {
                $this->logger->warning('Modèle Gemini inconnu ou retiré', ['model' => $model]);
            }

            // 429, 5xx et un modèle inconnu ou retiré disent « pas ici, pas
            // maintenant » : la chaîne continue, un autre modèle peut répondre.
            // Les autres 4xx disent « pas comme ça » : les rejouer ailleurs ne
            // ferait que retarder le seul message qui aide.
            throw match (true) {
                429 === $status => new RecipeGeneratorUnavailableException(
                    $this->quotaMessage($payload),
                    ModelFailure::Quota,
                    $detail,
                ),
                $unknownModel => new RecipeGeneratorUnavailableException(
                    sprintf(
                        'Le modèle Gemini « %s » est inconnu ou retiré. Vérifiez GEMINI_MODEL, GEMINI_RECIPE_MODEL et GEMINI_RECEIPT_MODEL.',
                        $model,
                    ),
                    ModelFailure::UnknownModel,
                    $detail,
                ),
                $status >= 500 => new RecipeGeneratorUnavailableException(
                    sprintf('Gemini est momentanément indisponible (%d).', $status),
                    ModelFailure::Unavailable,
                    $detail,
                ),
                400 === $status => new RecipeGeneratorRejectedException(
                    'Requête refusée par Gemini. Vérifiez que GEMINI_MODEL, GEMINI_RECIPE_MODEL et GEMINI_RECEIPT_MODEL désignent des modèles existants.',
                    ModelFailure::Rejected,
                    $detail,
                ),
                401 === $status, 403 === $status => new RecipeGeneratorRejectedException(
                    'Clé GEMINI_API_KEY invalide ou sans accès à ce modèle.',
                    ModelFailure::InvalidKey,
                    $detail,
                ),
                default => new RecipeGeneratorRejectedException(
                    sprintf('Le générateur de recettes a échoué (%d) : %s', $status, $message),
                    ModelFailure::Rejected,
                    $detail,
                ),
            };
        }

        $text = $this->extractText($payload);

        if (null === $text) {
            $this->logger->error('Réponse Gemini inexploitable', [
                'model' => $model,
                'status' => $payload['status'] ?? null,
                'body' => $payload,
            ]);

            throw new RecipeGeneratorRejectedException(
                'Réponse inexploitable du générateur de recettes.',
                ModelFailure::Unreadable,
                sprintf('HTTP %d : aucun texte dans la réponse', $status),
            );
        }

        return $text;
    }

    /**
     * Un appel à l'Interactions API.
     *
     * `timeout` seul est un délai d'inactivité : un modèle qui égrène sa
     * réponse le repousserait sans fin. `max_duration` borne la durée totale.
     *
     * @param array<string, mixed> $body
     *
     * @return array{int, array<string, mixed>} le statut et la charge utile
     */
    private function send(array $body, float $deadline): array
    {
        $left = $deadline - $this->clock->now();

        // Plus de temps : aucune requête ne part, c'est un délai dépassé.
        if ($left <= 1e-6) {
            throw new RecipeGeneratorUnavailableException(
                'Le service de recettes ne répond pas. Réessayez dans un instant.',
                ModelFailure::Timeout,
                sprintf('délai de la tentative écoulé (%s s)', $this->attemptSeconds()),
            );
        }

        try {
            $response = $this->httpClient->request('POST', self::ENDPOINT, [
                'headers' => [
                    'x-goog-api-key' => $this->apiKey,
                    'Content-Type' => 'application/json',
                ],
                'json' => $body,
                'timeout' => $left,
                'max_duration' => $left,
            ]);

            $status = $response->getStatusCode();
            /** @var array<string, mixed> $payload */
            $payload = $response->toArray(false);
        } catch (ExceptionInterface $exception) {
            $this->logger->error('Appel Gemini impossible', [
                'model' => $body['model'] ?? null,
                'error' => $exception->getMessage(),
            ]);

            // Injoignable n'est pas refusé : un autre modèle, ou un autre
            // fournisseur, peut très bien répondre.
            throw new RecipeGeneratorUnavailableException(
                'Le service de recettes ne répond pas. Réessayez dans un instant.',
                $exception instanceof TimeoutExceptionInterface ? ModelFailure::Timeout : ModelFailure::Unavailable,
                mb_substr($exception->getMessage(), 0, 200),
                $exception,
            );
        }

        return [$status, $payload];
    }

    /**
     * Une liste séparée par des virgules, blancs et éléments vides retirés.
     *
     * @return list<string>
     */
    private static function parseModels(string $value): array
    {
        return array_values(array_filter(
            array_map(trim(...), explode(',', $value)),
            static fn (string $model): bool => '' !== $model,
        ));
    }

    /**
     * Quota du jour ou de la minute : deux attentes très différentes.
     *
     * Le `retryDelay` que Google joint au 429 est un piège — il annonce une
     * poignée de secondes même sur un quota journalier, qui ne repart qu'à
     * minuit. Le discriminant fiable est `quotaId`.
     *
     * @param array<string, mixed> $payload
     */
    private function quotaMessage(array $payload): string
    {
        $quotaId = $this->quotaId($payload);

        if (null !== $quotaId && str_contains($quotaId, 'PerDay')) {
            return 'Quota quotidien Gemini atteint : il repart à minuit, heure du Pacifique.';
        }

        return 'Quota Gemini dépassé : trop de requêtes en peu de temps. Réessayez dans quelques instants.';
    }

    /**
     * L'identifiant du quota dépassé, dans `error.details[].violations[]`.
     *
     * `details` est un tableau non ordonné, et parfois absent : on filtre sur
     * `@type`, jamais sur un index.
     *
     * @param array<string, mixed> $payload
     */
    private function quotaId(array $payload): ?string
    {
        $details = $payload['error']['details'] ?? null;

        if (!is_array($details)) {
            return null;
        }

        foreach ($details as $detail) {
            if (!is_array($detail) || !is_array($detail['violations'] ?? null)) {
                continue;
            }

            if (!str_ends_with((string) ($detail['@type'] ?? ''), 'google.rpc.QuotaFailure')) {
                continue;
            }

            foreach ($detail['violations'] as $violation) {
                if (is_array($violation) && is_string($violation['quotaId'] ?? null)) {
                    return $violation['quotaId'];
                }
            }
        }

        return null;
    }

    /**
     * Le texte vit dans `steps[].content[].text`.
     *
     * `output_text` est une commodité des SDK, absente de la réponse REST ; le
     * premier step est un `thought` sans contenu, d'où le parcours complet plutôt
     * qu'un accès direct au premier élément.
     *
     * @param array<string, mixed> $payload
     */
    private function extractText(array $payload): ?string
    {
        // Conservé au cas où l'API exposerait un jour ce raccourci.
        if (is_string($payload['output_text'] ?? null) && '' !== trim($payload['output_text'])) {
            return $payload['output_text'];
        }

        if (!is_array($payload['steps'] ?? null)) {
            return null;
        }

        $latest = null;

        foreach ($payload['steps'] as $step) {
            if (!is_array($step) || !is_array($step['content'] ?? null)) {
                continue;
            }

            $parts = [];
            foreach ($step['content'] as $block) {
                if (is_array($block) && 'text' === ($block['type'] ?? null) && is_string($block['text'] ?? null)) {
                    $parts[] = $block['text'];
                }
            }

            // On retient le dernier bloc de texte produit par le modèle.
            if ([] !== $parts) {
                $latest = implode('', $parts);
            }
        }

        return null !== $latest && '' !== trim($latest) ? $latest : null;
    }
}
