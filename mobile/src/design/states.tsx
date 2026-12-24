import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from './controls';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Pictogram } from './icons';
import { BigTitle, Lead, Screen, SectionTitle, TopBar } from './layout';
import { HeroPlate, Plate } from './Plate';
import { corner, grounds, gutter, palette, space, type, type Ground } from './tokens';

/** A wait: an empty plate, and what is being done. With a ground, it already has the color of the page to come. */
export function Waiting({ label, ground }: { label?: string; ground?: Ground }) {
  return (
    <View
      style={[styles.waiting, undefined !== ground && { backgroundColor: grounds[ground].base }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? 'Chargement en cours'}
    >
      <View style={styles.plate}>
        <Plate ground={ground ?? 'white'} size={132} />
        <ActivityIndicator color={palette.ink} style={StyleSheet.absoluteFill} />
      </View>
      {label ? <Text style={[type.label, styles.waitingLabel]}>{label}</Text> : null}
    </View>
  );
}

/** A screen that could not be loaded: a broken plate, what is still safe, one way out. */
export function Breakdown({
  title,
  message,
  onRetry,
  onBack,
  ground = 'coral',
}: {
  title: string;
  message: string;
  onRetry: () => void;
  /** For a screen without a tab bar: the way out must not depend on the network. */
  onBack?: () => void;
  ground?: Ground;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.page, { backgroundColor: grounds[ground].base }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.zone, onBack && { paddingTop: insets.top + space.md }]}>
          {onBack ? <TopBar onPress={onBack} /> : null}
          <Plate ground={ground} size={250} broken style={styles.centered} />
          <BigTitle ground={ground} small>
            {title}
          </BigTitle>
        </View>
        <View style={styles.sheet} accessibilityLiveRegion="polite">
          <Text style={[type.body, styles.ink]}>{message}</Text>
          <View style={styles.push} />
          <Button label="Réessayer" onPress={onRetry} />
        </View>
      </ScrollView>
    </View>
  );
}

/**
 * What the server does while one waits, in the order it does it. Not a progress
 * bar: it reports none. These are the real steps of the work, at the times
 * observed for each.
 */
const SEARCH_STEPS = [
  { until: 8, label: 'Je lis vos placards' },
  { until: 26, label: "J'assemble un plat" },
  { until: Infinity, label: 'Je vérifie ce que vous ne mangez pas' },
];
const LONG_WAIT = 55;

/** The model is thinking: about a minute, during which one may leave. */
export function Searching({
  elapsed,
  onCancel,
  top,
}: {
  elapsed: number;
  onCancel: () => void;
  top?: React.ReactNode;
}) {
  const current = SEARCH_STEPS.findIndex(({ until }) => elapsed < until);

  return (
    <Screen
      ground="yellow"
      hero={<HeroPlate ground="yellow" />}
      top={top}
      zone={
        <>
          <BigTitle ground="yellow">Je regarde ce que vous avez</BigTitle>
          <Lead ground="yellow">
            {elapsed < LONG_WAIT
              ? "Encore une petite minute. Vous pouvez faire autre chose, je garde l'idée au chaud."
              : "C'est plus long que d'habitude. Vous pouvez faire autre chose, je continue."}
          </Lead>
        </>
      }
    >
      <View accessible accessibilityRole="progressbar" accessibilityLabel={SEARCH_STEPS[current].label} style={styles.steps}>
        {SEARCH_STEPS.map(({ label }, index) => (
          <View key={label} style={styles.step}>
            <View style={[styles.bullet, index < current && styles.bulletDone, index === current && styles.bulletNow]}>
              {index < current ? <Pictogram name="check" size={18} color={palette.white} weight={3.4} /> : null}
            </View>
            <Text style={[index === current ? type.section : type.button, index > current ? styles.later : styles.ink, styles.stepText]}>
              {label}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.push} />
      <Button label="Laisser tomber" kind="quiet" onPress={onCancel} />
    </Screen>
  );
}

/** The cupboards before their content: everything already in its place, nothing named. */
export function CupboardsWaiting() {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Chargement de vos placards" style={styles.page}>
      <View style={[styles.zone, styles.cupboards]}>
        <BigTitle ground="coral" small>
          Placards
        </BigTitle>
        <Text style={[type.button, styles.ink]}>À manger en premier</Text>
        <View style={styles.plates}>
          {[0, 1, 2].map((index) => (
            <View key={index} style={styles.plateSlot}>
              <Plate ground="coral" size={104} />
              <View style={styles.plateName} />
            </View>
          ))}
        </View>
      </View>
      <View style={styles.sheet}>
        <SectionTitle>Rien ne presse</SectionTitle>
        {[120, 160, 96, 140].map((width) => (
          <View key={width} style={styles.row}>
            <View style={styles.dot} />
            <View style={[styles.bar, { width }]} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },

  waiting: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: gutter, gap: space.md },
  waitingLabel: { color: palette.ink, textAlign: 'center' },
  plate: { width: 132, height: 132 },

  page: { flex: 1 },
  scroll: { flexGrow: 1 },
  zone: { paddingHorizontal: gutter, paddingTop: space.xxl, paddingBottom: 28, gap: space.lg },
  centered: { alignSelf: 'center' },
  sheet: {
    flexGrow: 1,
    padding: gutter,
    gap: 14,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },
  push: { flexGrow: 1 },

  steps: { gap: space.sm },
  step: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 14 },
  stepText: { flex: 1 },
  later: { color: palette.muted },
  bullet: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.mist },
  bulletDone: { backgroundColor: palette.ink },
  bulletNow: { backgroundColor: grounds.coral.base },

  cupboards: { backgroundColor: grounds.coral.base },
  plates: { flexDirection: 'row', justifyContent: 'space-between' },
  plateSlot: { alignItems: 'center', gap: 10 },
  plateName: { width: 70, height: 16, borderRadius: 8, backgroundColor: 'rgba(255, 255, 255, 0.55)' },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  dot: { width: 52, height: 52, borderRadius: 26, backgroundColor: palette.mist },
  bar: { height: 18, borderRadius: 9, backgroundColor: palette.mist },
});
