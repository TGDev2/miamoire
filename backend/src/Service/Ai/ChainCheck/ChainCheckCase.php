<?php

declare(strict_types=1);

namespace App\Service\Ai\ChainCheck;

/**
 * Ce qu'on envoie à chaque modèle d'une chaîne pour la contrôler : la vraie
 * consigne, le vrai message et le vrai schéma de la tâche.
 */
final readonly class ChainCheckCase
{
    /**
     * @param array<string, mixed>                          $schema
     * @param list<array{mediaType: string, data: string}> $images  données en base64
     */
    public function __construct(
        public string $systemPrompt,
        public string $userPayload,
        public array $schema,
        public array $images = [],
    ) {
    }
}
