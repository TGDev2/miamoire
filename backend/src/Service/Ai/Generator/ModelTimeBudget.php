<?php

declare(strict_types=1);

namespace App\Service\Ai\Generator;

use Psr\Log\LoggerInterface;

/**
 * Le temps accordé aux modèles : un délai par tentative et un budget total
 * pour toute la chaîne.
 *
 * Valeurs par défaut :
 * - 45 s par tentative, soit environ 1,5 fois la plus lente réponse mesurée
 *   le 19/12/2026 (30,6 s, donc 1,47 ×) : un modèle lent mais vivant aboutit ;
 * - 90 s pour la chaîne, soit deux tentatives complètes, avec 30 s de marge
 *   sous les 120 s après lesquelles le serveur (`max_execution_time`) et le
 *   client mobile abandonnent : la demande finit toujours par un message
 *   propre, jamais par une erreur fatale.
 *
 * Une valeur vide garde le défaut sans bruit ; une valeur qui n'est pas un
 * nombre fini strictement positif garde le défaut avec un avertissement. Un
 * délai par tentative plus long que le budget total est ramené au budget.
 */
final class ModelTimeBudget
{
    public const DEFAULT_ATTEMPT_SECONDS = 45.0;
    public const DEFAULT_CHAIN_SECONDS = 90.0;

    private readonly float $attemptSeconds;

    private readonly float $chainSeconds;

    public function __construct(string $attemptTimeout = '', string $chainBudget = '', ?LoggerInterface $logger = null)
    {
        $attempt = self::read($attemptTimeout, self::DEFAULT_ATTEMPT_SECONDS, 'MODEL_ATTEMPT_TIMEOUT', $logger);
        $chain = self::read($chainBudget, self::DEFAULT_CHAIN_SECONDS, 'MODEL_CHAIN_BUDGET', $logger);

        if ($attempt > $chain) {
            $logger?->warning('Délai d\'une tentative plus long que le budget de la chaîne, ramené au budget', [
                'variable' => 'MODEL_ATTEMPT_TIMEOUT',
                'value' => $attempt,
                'budget' => $chain,
            ]);
            $attempt = $chain;
        }

        $this->attemptSeconds = $attempt;
        $this->chainSeconds = $chain;
    }

    /** Le délai d'une tentative, en secondes ; jamais plus que chainSeconds(). */
    public function attemptSeconds(): float
    {
        return $this->attemptSeconds;
    }

    /** Le budget total d'une chaîne, en secondes. */
    public function chainSeconds(): float
    {
        return $this->chainSeconds;
    }

    private static function read(string $value, float $default, string $variable, ?LoggerInterface $logger): float
    {
        $trimmed = trim($value);

        if ('' === $trimmed) {
            return $default;
        }

        // `1e999` est numérique mais vaut INF : refusé comme le reste.
        if (is_numeric($trimmed) && is_finite((float) $trimmed) && (float) $trimmed > 0) {
            return (float) $trimmed;
        }

        $logger?->warning('Réglage de temps de la chaîne de modèles invalide, valeur par défaut appliquée', [
            'variable' => $variable,
            'value' => $value,
            'default' => $default,
        ]);

        return $default;
    }
}
