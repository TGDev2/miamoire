import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { StockItem } from '../api/types';
import { artFor } from '../design/foods';
import { FoodDot } from '../design/Plate';
import { palette, touch, type } from '../design/tokens';
import { dateText, nameOf, rowDetail } from './stockText';

/** « One less » only where it means something: things one counts, or several packs. A jar of spice has a level. */
export const canTakeOne = (item: StockItem) =>
  !item.isArchived && !item.spice && (item.isDiscreteUnit || item.numberOfPackages > 1);

/** A food of the cupboards: a tap opens it, « −1 » takes one without leaving the list. */
export const StockRow = React.memo(function StockRow({
  item,
  now,
  grouped = false,
  onOpen,
  onTakeOne,
}: {
  item: StockItem;
  now: Date;
  /** The title above already says where. */
  grouped?: boolean;
  onOpen: (item: StockItem) => void;
  onTakeOne: (item: StockItem) => void;
}) {
  const { text, pressing } = dateText(item, now);
  const detail = rowDetail(item, grouped);

  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={[nameOf(item), detail, text].filter(Boolean).join(', ')}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}
      >
        <FoodDot food={artFor(nameOf(item), Boolean(item.spice))} />
        <View style={styles.text}>
          <Text style={[type.row, styles.ink]}>{nameOf(item)}</Text>
          {/* Together under the name: beside a long name, a date gets squeezed. */}
          <Text style={[type.small, styles.muted]}>
            {detail}
            {detail && text ? ', ' : ''}
            {text ? <Text style={pressing && styles.soon}>{text}</Text> : null}
          </Text>
        </View>
      </Pressable>
      {canTakeOne(item) ? (
        <Pressable
          onPress={() => onTakeOne(item)}
          accessibilityRole="button"
          accessibilityLabel={`En retirer un : ${nameOf(item)}`}
          style={({ pressed }) => [styles.take, pressed && styles.pressed]}
        >
          <Text style={[type.button, styles.ink]}>−1</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  main: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  soon: { color: palette.soon },
  pressed: { opacity: 0.6 },
  take: {
    width: touch + 6,
    height: touch,
    borderRadius: touch / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.mist,
  },
});
