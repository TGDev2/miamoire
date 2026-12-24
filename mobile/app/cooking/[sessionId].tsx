import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';

import { readSession, type CookingSession } from '../../src/cooking/cookingSessions';
import { Breakdown, Waiting } from '../../src/design/states';
import { CookMode } from '../../src/recipes/CookMode';
import { RecipeGone } from '../../src/recipes/RecipeGone';

/**
 * Une session de cuisine, ouverte depuis une fiche recette ou depuis la notification
 * d'un minuteur (l'étape qu'il réclame s'affiche d'elle-même). `?end=1` va droit à
 * la fin du repas, pour qui a cuisiné sans le téléphone.
 *
 * La session se relit sur le téléphone, sans réseau : la notification doit pouvoir
 * rouvrir l'étape application tuée. Les minuteurs, eux, vivent dans `TimerProvider`.
 */
export default function CookingSessionScreen() {
  const router = useRouter();
  const { sessionId, end } = useLocalSearchParams<{ sessionId: string; end?: string }>();

  const [session, setSession] = useState<CookingSession | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setSession(await readSession(sessionId));
    } catch {
      setError('Impossible de relire cette session sur le téléphone.');
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (null !== error) {
    return (
      <Breakdown
        title="Je ne retrouve pas la recette"
        message={error}
        onRetry={() => void load()}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/today'))}
      />
    );
  }

  if (undefined === session) return <Waiting ground="coral" />;
  if (null === session) return <RecipeGone action="Voir le plat du soir" onAction={() => router.replace('/today')} />;

  return <CookMode key={session.id} session={session} atTable={'1' === end} />;
}
