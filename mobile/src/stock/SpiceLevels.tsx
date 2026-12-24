import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { SpiceLevelValue } from '../api/types';
import { palette, space, type } from '../design/tokens';

const SPICE = '#B9702B';

const LEVELS: ReadonlyArray<{ value: SpiceLevelValue; label: string; full: number }> = [
  { value: 'full', label: 'Plein', full: 0.94 },
  { value: 'three_quarters', label: 'Trois quarts', full: 0.72 },
  { value: 'half', label: 'Moitié', full: 0.5 },
  { value: 'quarter', label: 'Un quart', full: 0.26 },
  { value: 'almost_empty', label: 'Presque vide', full: 0.09 },
];

/** Five jars to compare with the one in hand: nobody weighs cumin. */
export function SpiceLevels({ value, onChange }: { value: SpiceLevelValue | null; onChange: (value: SpiceLevelValue) => void }) {
  return (
    <View style={styles.row}>
      {LEVELS.map(({ value: level, label, full }) => {
        const on = level === value;

        return (
          <Pressable
            key={level}
            onPress={() => onChange(level)}
            accessibilityRole="radio"
            accessibilityLabel={`Pot ${label.toLowerCase()}`}
            accessibilityState={{ checked: on }}
            style={styles.level}
          >
            <View style={[styles.jar, on && styles.jarOn]}>
              <View style={[styles.inside, { height: `${full * 100}%` }]} />
            </View>
            <Text maxFontSizeMultiplier={1.1} style={[type.small, styles.label]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  level: { flex: 1, alignItems: 'center', gap: space.xs },
  jar: {
    alignSelf: 'stretch',
    height: 78,
    padding: 3,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: palette.white,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    backgroundColor: palette.mist,
  },
  jarOn: { borderColor: palette.ink },
  inside: { borderRadius: 9, backgroundColor: SPICE },
  label: { color: palette.ink, textAlign: 'center' },
});
