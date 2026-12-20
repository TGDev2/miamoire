import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, EmptyState, ErrorBanner, Loader } from '../../src/components/ui';
import { readSession, type CookingSession } from '../../src/cooking/cookingSessions';
import { CookMode } from '../../src/recipes/CookMode';
import { spacing } from '../../src/theme';

/**
 * Une session de cuisine, ouverte depuis une fiche recette ou depuis la notification
 * d'un minuteur (`?step=<n>` désigne l'étape, à partir de 0).
 *
 * La session se relit sur le téléphone, sans réseau : la notification doit pouvoir
 * rouvrir l'étape application tuée. Les minuteurs, eux, vivent dans `TimerProvider`.
 */
export default function CookingSessionScreen() {
  const { sessionId, step } = useLocalSearchParams<{ sessionId: string; step?: string }>();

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

  if (error) {
    return (
      <View style={styles.failure}>
        <ErrorBanner message={error} />
        <Button label="Réessayer" onPress={() => void load()} />
      </View>
    );
  }

  if (session === undefined) return <Loader />;

  if (session === null) {
    return (
      <EmptyState
        icon="pot-steam-outline"
        title="Session introuvable"
        description="Cette cuisine n'est plus enregistrée sur ce téléphone."
      />
    );
  }

  const requested = Number.parseInt(step ?? '', 10);
  const initialStep = Number.isInteger(requested) && requested >= 0 ? requested : undefined;

  return <CookMode key={session.id} session={session} initialStep={initialStep} />;
}

const styles = StyleSheet.create({
  failure: { padding: spacing.lg, gap: spacing.lg },
});
