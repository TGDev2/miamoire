import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Card, EmptyState, ErrorBanner, Loader } from '../../src/components/ui';
import { readSession, type CookingSession } from '../../src/cooking/cookingSessions';
import { colors, radius, spacing, text } from '../../src/theme';
import { syncTimerNotification } from '../../src/timers/timerNotifications';
import { settleTimers, startTimer, upsertTimer, type Timer } from '../../src/timers/timerRules';
import { readTimers, updateTimers } from '../../src/timers/timerStore';

/** « 14:32:05 » : l'heure à laquelle un minuteur sonne ou a sonné. */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function timerLine(timer: Timer): string {
  switch (timer.state) {
    case 'running':
      return `Sonne à ${clock(timer.endsAt)}`;
    case 'paused':
      return 'En pause';
    default:
      return `A sonné à ${clock(timer.firedAt ?? timer.endsAt)}`;
  }
}

/**
 * Une session de cuisine, ouverte depuis une recette ou depuis la notification
 * d'un minuteur (`?step=<n>` désigne l'étape, à partir de 0).
 *
 * Écran minimal : le titre, l'étape demandée et les minuteurs de la session.
 * Tout se relit sur le téléphone (session et minuteurs enregistrés), sans
 * réseau : la notification doit pouvoir rouvrir l'étape application tuée.
 */
export default function CookingSessionScreen() {
  const { sessionId, step } = useLocalSearchParams<{ sessionId: string; step?: string }>();

  const [session, setSession] = useState<CookingSession | null | undefined>(undefined);
  const [timers, setTimers] = useState<Timer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [found, stored] = await Promise.all([readSession(sessionId), readTimers()]);
      setSession(found);
      setTimers(settleTimers(stored, Date.now()).filter((timer) => timer.sessionId === sessionId));
    } catch {
      setError('Impossible de relire cette session sur le téléphone.');
    }
  }, [sessionId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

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

  const steps = session.recipe.steps;
  const requested = Number.parseInt(step ?? '0', 10);
  const stepIndex = Number.isInteger(requested) ? Math.min(Math.max(requested, 0), steps.length - 1) : 0;
  const stepText = steps[stepIndex] ?? '';

  const startTrialTimer = async () => {
    setNotice(null);
    const timer = startTimer(
      { sessionId: session.id, stepIndex, stepText, recipeName: session.recipe.recipeName, durationMs: 60_000 },
      Date.now(),
    );

    try {
      await updateTimers((current) => upsertTimer(current, timer));
      const scheduled = await syncTimerNotification(timer);
      if (!scheduled) setNotice('Notifications refusées : le minuteur ne sonnera pas application fermée.');
    } catch {
      setNotice("Le minuteur n'a pas pu être enregistré.");
    }
    await load();
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {session.recipe.recipeName}
      </Text>

      <Card style={styles.step}>
        <Text style={text.label}>
          Étape {stepIndex + 1} sur {steps.length}
        </Text>
        <Text style={styles.stepText}>{stepText}</Text>
      </Card>

      {timers.length > 0 ? (
        <View style={styles.timers}>
          <Text style={text.label}>Minuteurs</Text>
          {timers.map((timer) => (
            <View key={timer.id} style={styles.timer}>
              <Text style={text.subheading}>{timer.label}</Text>
              <Text style={text.data}>{timerLine(timer)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {notice ? <ErrorBanner message={notice} /> : null}

      {__DEV__ ? (
        <Button label="Minuteur d'essai 1 min" icon="timer-outline" variant="secondary" onPress={() => void startTrialTimer()} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.lg },
  failure: { padding: spacing.lg },
  title: { ...text.title },
  step: { gap: spacing.sm },
  stepText: { ...text.body, fontSize: 22, lineHeight: 30 },
  timers: { gap: spacing.sm },
  timer: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
});
