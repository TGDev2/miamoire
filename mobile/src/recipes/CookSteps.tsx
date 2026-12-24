import React, { useEffect, useMemo } from 'react';
import { BackHandler, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Recipe } from '../api/types';
import { Button, TextLink } from '../design/controls';
import { Pictogram } from '../design/icons';
import { BigTitle, Lead, Notice, Screen, TopBar } from '../design/layout';
import { corner, face, grounds, palette, space, touch, type, type Ground } from '../design/tokens';
import * as haptics from '../haptics';
import { spiceDoseText, spiceLinesForStep } from '../spices/spiceDisplay';
import { clockLabel } from '../timeline/progress';
import type { Timeline } from '../timeline/schedule';
import { planBars } from '../timeline/stove';
import { useTimers } from '../timers/TimerProvider';
import { displayedRemainingMs, type Timer } from '../timers/timerRules';
import { formatRemaining, stepTimer } from '../timers/timerTray';
import { useNow } from '../timers/useNow';
import { stepText, type ReadSteps } from './recipeSteps';

/** The whole recipe while it cooks: what is done, what runs, and in what order to do the rest. */
export function CookSteps({
  recipe,
  read,
  ground,
  timeline,
  endAt,
  now,
  current,
  done,
  timers,
  notice,
  onToggle,
  onLaunch,
  onIngredients,
  onClose,
}: {
  recipe: Recipe;
  read: ReadSteps;
  ground: Ground;
  timeline: Timeline;
  endAt: number;
  now: number;
  current: number | null;
  done: readonly number[];
  timers: readonly Timer[];
  /** Why the timers may stay silent. */
  notice: string | null;
  onToggle: (index: number) => void;
  onLaunch: (index: number) => void;
  onIngredients: () => void;
  onClose: () => void;
}) {
  const over = done.length === read.steps.length;

  // The back gesture returns to the stove: it must not leave the kitchen.
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  return (
    <Screen
      ground={ground}
      top={
        <TopBar picto="close" onPress={onClose}>
          {over ? null : <Text style={[type.label, styles.ink]}>À table vers {clockLabel(endAt)}</Text>}
        </TopBar>
      }
      zone={
        <>
          <BigTitle ground={ground} small>
            {recipe.recipeName}
          </BigTitle>
          {read.structured ? (
            <Plan timeline={timeline} now={now} current={current} />
          ) : (
            <Lead ground={ground}>{"Cette recette ne dit pas ce qu'on peut faire en même temps. Suivez-la dans l'ordre."}</Lead>
          )}
        </>
      }
    >
      {null !== notice ? (
        <>
          <Notice>{notice}</Notice>
          <TextLink label="Ouvrir les réglages du téléphone" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}

      {read.steps.map((step, index) => {
        const checked = done.includes(index);
        const active = index === current;
        const timed = stepTimer(step);
        const timer = timers.find((entry) => entry.stepIndex === index && 'done' !== entry.state);

        return (
          <View key={`step-${index}`} style={[styles.step, active && styles.stepActive]}>
            <Pressable
              onPress={() => onToggle(index)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={`Étape ${index + 1}. ${step.text}`}
              accessibilityHint={checked ? 'Marquer comme à faire' : 'Marquer comme faite'}
              style={({ pressed }) => [styles.line, pressed && styles.pressed]}
            >
              <View style={[styles.tick, checked && styles.tickOn, active && styles.tickActive]}>
                {checked ? (
                  <Pictogram name="check" size={24} color={palette.white} weight={3} />
                ) : (
                  <Text style={[type.row, styles.number]}>{index + 1}</Text>
                )}
              </View>
              <View style={styles.text}>
                <Text style={[type.body, styles.ink, active && styles.strong, checked && styles.struck]}>{stepText(step.text)}</Text>
                {checked
                  ? null
                  : spiceLinesForStep(recipe, index).map((line, position) => (
                      <Text key={`spice-${position}`} style={[type.label, styles.muted]}>
                        {spiceDoseText(line)}
                      </Text>
                    ))}
              </View>
            </Pressable>
            {undefined !== timer ? (
              <TimerPill timer={timer} />
            ) : null !== timed && !checked ? (
              <Button label={`Lancer ${timed.label}`} kind={active ? 'main' : 'quiet'} onPress={() => onLaunch(index)} style={styles.pill} />
            ) : null}
          </View>
        );
      })}
      <Button label="Voir les ingrédients" kind="quiet" onPress={onIngredients} />
    </Screen>
  );
}

function TimerPill({ timer }: { timer: Timer }) {
  const { pause, resume } = useTimers();
  const running = 'running' === timer.state;
  const now = useNow(running);
  const time = formatRemaining(displayedRemainingMs(timer, now));

  return (
    <Pressable
      onPress={() => {
        haptics.tap();
        void (running ? pause(timer.id) : resume(timer.id));
      }}
      accessibilityRole="button"
      accessibilityLabel={`${running ? 'Mettre en pause' : 'Reprendre'} : ${timer.label}, ${time} restantes`}
      style={({ pressed }) => [styles.pill, styles.running, !running && styles.paused, pressed && styles.pressed]}
    >
      <Pictogram name={running ? 'pause' : 'play'} size={22} color={palette.white} weight={3} />
      <Text style={[type.button, styles.runningText]}>{time}</Text>
    </Pressable>
  );
}

/** Who cooks what, and when: a line per step, the time runs to the right. */
function Plan({ timeline, now, current }: { timeline: Timeline; now: number; current: number | null }) {
  const { bars, nowAt } = useMemo(() => planBars(timeline, now, current), [timeline, now, current]);

  return (
    <View style={styles.plan} accessible accessibilityLabel={`${bars.filter(({ look }) => 'done' === look).length} étapes faites sur ${bars.length}`}>
      {/* Under the bars: it must not cross out what they say. */}
      <View style={styles.nowRoom} pointerEvents="none">
        <View style={[styles.now, { left: `${nowAt * 100}%` }]} />
      </View>
      {bars.map(({ index, name, from, to, look, label }) => (
        <View key={index} style={styles.planRow}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1} style={[type.small, styles.planName]}>
            {index + 1}. {name}
          </Text>
          <View style={styles.planLane}>
            <View style={[styles.bar, bar[look], { left: `${from * 100}%`, width: `${(to - from) * 100}%` }]}>
              {null !== label ? (
                <Text numberOfLines={1} maxFontSizeMultiplier={1} style={[styles.barText, 'alone' === look && styles.runningText]}>
                  {label}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

const NAMES = 124;

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  strong: { fontFamily: face.extraBold },
  struck: { color: palette.muted, textDecorationLine: 'line-through' },
  pressed: { opacity: 0.6 },

  step: { gap: 10 },
  stepActive: { marginHorizontal: -10, padding: 10, paddingBottom: 14, borderRadius: corner.card, backgroundColor: palette.alertWash },
  line: { flexDirection: 'row', gap: 14 },
  tick: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.mist },
  tickOn: { backgroundColor: palette.ink },
  tickActive: { backgroundColor: palette.white },
  number: { color: palette.ink, fontFamily: face.extraBold },
  text: { flex: 1, gap: space.xs, paddingTop: 9 },
  pill: { alignSelf: 'flex-start', marginLeft: 58, minHeight: touch, paddingVertical: space.sm, borderRadius: touch / 2 },
  running: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 18, backgroundColor: palette.ink },
  paused: { backgroundColor: palette.muted },
  runningText: { color: palette.white, fontVariant: ['tabular-nums'] },

  plan: { padding: space.lg, gap: 7, borderRadius: corner.card, backgroundColor: palette.white },
  planRow: { minHeight: 28, flexDirection: 'row', alignItems: 'center' },
  planName: { width: NAMES, color: palette.ink, fontFamily: face.semiBold },
  planLane: { flex: 1, height: 28 },
  bar: { position: 'absolute', top: 0, bottom: 0, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  barText: { fontFamily: face.semiBold, fontSize: 15, lineHeight: 20, color: palette.ink },
  nowRoom: { position: 'absolute', top: space.sm, bottom: space.sm, left: space.lg + NAMES, right: space.lg },
  now: { position: 'absolute', top: 0, bottom: 0, width: 3, marginLeft: -1, borderRadius: 2, backgroundColor: palette.soon },
});

const bar = StyleSheet.create({
  done: { backgroundColor: palette.mistPressed },
  alone: { backgroundColor: palette.ink },
  yours: { backgroundColor: grounds.coral.base },
  later: { backgroundColor: palette.mistPressed },
});
