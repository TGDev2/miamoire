/**
 * Le bandeau des minuteurs : tous ceux de toutes les recettes, d'un coup d'œil.
 *
 * Téléphone posé, mains occupées : le reste se lit à bout de bras en gros
 * chiffres machine, et chaque geste (pause, reprise, +1 min, arrêt) est un
 * seul appui sur une cible d'au moins 48 px. L'ordre et les formats viennent de
 * `timerTray.ts` ; ici on dessine.
 */

import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import * as haptics from '../haptics';
import { colors, font, radius, spacing, text, thermal } from '../theme';
import { useTimers } from './TimerProvider';
import { itemSpeech, trayItems, type TrayAction, type TrayItem } from './timerTray';

/** L'heure, rafraîchie chaque seconde tant que `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, [active]);

  return now;
}

/**
 * Rien à afficher sans minuteur, sauf si `alwaysShowNotice` : le mode cuisine
 * doit dire que les minuteurs ne sonneront pas application fermée dès qu'on y entre.
 */
export function TimerTray({ alwaysShowNotice = false }: { alwaysShowNotice?: boolean }) {
  const { timers, notice, problem, pause, resume, extend, stop } = useTimers();
  const router = useRouter();
  const ticking = timers.some((timer) => timer.state === 'running');
  const now = useNow(ticking);
  const items = useMemo(() => trayItems(timers, now), [timers, now]);

  const showNotice = notice !== null && (items.length > 0 || alwaysShowNotice);
  if (items.length === 0 && !showNotice && !problem) return null;

  const run = (item: TrayItem, action: TrayAction) => {
    haptics.tap();
    if (action.kind === 'pause') void pause(item.id);
    else if (action.kind === 'resume') void resume(item.id);
    else if (action.kind === 'extend') void extend(item.id);
    else void stop(item.id);
  };

  return (
    <View style={styles.tray} accessibilityLabel="Minuteurs">
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      {showNotice ? <Text style={styles.notice}>{notice}</Text> : null}

      {items.map((item) => (
        <View
          key={item.id}
          style={[styles.item, item.state === 'done' && styles.itemDone]}
          accessible={false}
        >
          <Pressable
            style={styles.itemHead}
            accessibilityRole="button"
            accessibilityLabel={itemSpeech(item)}
            accessibilityHint="Ouvre l'étape"
            onPress={() => router.push(`/cooking/${encodeURIComponent(item.sessionId)}?step=${item.stepIndex}`)}
          >
            <View style={styles.itemText}>
              <Text style={styles.label} numberOfLines={2}>
                {item.label}
              </Text>
              <Text style={styles.recipe} numberOfLines={1}>
                {item.recipeName}
              </Text>
            </View>
            <Text style={[styles.remaining, item.state === 'done' && styles.remainingDone]}>
              {item.state === 'done' ? 'Terminé' : item.remaining}
            </Text>
          </Pressable>

          <View style={styles.actions}>
            {item.actions.map((action) => (
              <Pressable
                key={action.kind}
                style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
                accessibilityRole="button"
                accessibilityLabel={`${action.label} : ${item.label}`}
                onPress={() => run(item, action)}
              >
                <Text style={[text.button, styles.actionText]}>{action.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  tray: { gap: spacing.sm },
  notice: {
    ...text.small,
    color: thermal.soon.line,
    backgroundColor: thermal.soon.wash,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  problem: {
    ...text.small,
    color: thermal.critical.line,
    backgroundColor: thermal.critical.wash,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  item: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.lg,
  },
  itemDone: { borderColor: thermal.critical.line, backgroundColor: thermal.critical.wash },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 64 },
  itemText: { flex: 1 },
  label: { fontFamily: font.sansSemiBold, fontSize: 17, lineHeight: 22, color: colors.ink },
  recipe: { ...text.small },
  remaining: { fontFamily: font.monoSemiBold, fontSize: 34, lineHeight: 42, color: colors.ink },
  remainingDone: { fontSize: 20, lineHeight: 26, color: thermal.critical.line },
  actions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border },
  action: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  actionPressed: { backgroundColor: colors.surfaceSunk },
  actionText: { color: colors.ink, textAlign: 'center' },
});
