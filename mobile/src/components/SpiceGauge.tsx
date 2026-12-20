import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { levelGauge } from '../spices/spiceDisplay';
import { colors, spacing, text } from '../theme';

/**
 * Le niveau d'un pot d'épice : cinq segments et son nom, à la place des grammes.
 *
 * Un état visuel a son équivalent déclaré : la jauge se lit « Niveau : Moitié » au lecteur d'écran,
 * et les segments eux-mêmes sont muets pour ne pas être énumérés un par un.
 */
export function SpiceGauge({ level, large = false }: { level: string; large?: boolean }) {
  const gauge = levelGauge(level);
  if (gauge === null) {
    return null;
  }

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Niveau : ${gauge.label}`}
    >
      <View style={styles.segments} importantForAccessibility="no-hide-descendants">
        {Array.from({ length: gauge.total }, (_, index) => (
          <View
            key={index}
            style={[styles.segment, large && styles.segmentLarge, index < gauge.filled && styles.segmentFilled]}
          />
        ))}
      </View>
      <Text style={large ? styles.labelLarge : text.data} importantForAccessibility="no">
        {gauge.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  segments: { flexDirection: 'row', gap: 3 },
  segment: {
    width: 14,
    height: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSunk,
  },
  segmentLarge: { width: 26, height: 14 },
  segmentFilled: { backgroundColor: colors.ink, borderColor: colors.ink },
  labelLarge: { ...text.heading },
});
