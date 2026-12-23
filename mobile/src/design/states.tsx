import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from './controls';
import { BigTitle, SectionTitle } from './layout';
import { Plate } from './Plate';
import { corner, grounds, gutter, palette, space, type, type Ground } from './tokens';

/** A wait: an empty plate, and what is being done. */
export function Waiting({ label, ground = 'white' }: { label?: string; ground?: Ground }) {
  return (
    <View
      style={styles.waiting}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? 'Chargement en cours'}
    >
      <View style={styles.plate}>
        <Plate ground={ground} size={132} />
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
  ground = 'coral',
}: {
  title: string;
  message: string;
  onRetry: () => void;
  ground?: Ground;
}) {
  return (
    <View style={[styles.page, { backgroundColor: grounds[ground].base }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.zone}>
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

  cupboards: { backgroundColor: grounds.coral.base },
  plates: { flexDirection: 'row', justifyContent: 'space-between' },
  plateSlot: { alignItems: 'center', gap: 10 },
  plateName: { width: 70, height: 16, borderRadius: 8, backgroundColor: 'rgba(255, 255, 255, 0.55)' },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  dot: { width: 52, height: 52, borderRadius: 26, backgroundColor: palette.mist },
  bar: { height: 18, borderRadius: 9, backgroundColor: palette.mist },
});
