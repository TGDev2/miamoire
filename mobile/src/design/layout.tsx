import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FoodDot } from './Plate';
import type { FoodArt } from './art';
import { Pictogram } from './icons';
import { corner, grounds, gutter, palette, space, textOn, type, type Ground } from './tokens';

/**
 * A screen: the colored zone that says one thing, then the white sheet that
 * holds what to do about it. The whole page scrolls as one, and the sheet always
 * reaches the bottom of the phone.
 */
export function Screen({
  ground,
  hero,
  zone,
  children,
}: {
  ground: Ground;
  /** A `HeroPlate`. The zone then leaves room for it above the title. */
  hero?: React.ReactNode;
  zone: React.ReactNode;
  children?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.page, { backgroundColor: grounds[ground].base }]}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {hero}
        <View style={[styles.zone, { paddingTop: insets.top + space.md }]}>
          {hero ? <View style={styles.heroRoom} pointerEvents="none" /> : null}
          {zone}
        </View>
        {children ? <View style={[styles.sheet, { paddingBottom: insets.bottom + space.xl }]}>{children}</View> : null}
      </ScrollView>
    </View>
  );
}

/** Past this, a title in the largest size takes the whole zone: it steps down on its own. */
const LONG_TITLE = 30;

/** The one sentence of the screen. It says what is true, not what the screen is called. */
export function BigTitle({ children, ground, small = false }: { children: string; ground: Ground; small?: boolean }) {
  return (
    <Text accessibilityRole="header" style={[small || children.length > LONG_TITLE ? type.title : type.hero, { color: textOn(ground) }]}>
      {children}
    </Text>
  );
}

export function Lead({ children, ground }: { children: string; ground: Ground }) {
  return <Text style={[type.body, { color: textOn(ground) }]}>{children}</Text>;
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[type.section, styles.ink]}>
      {children}
    </Text>
  );
}

/** One food, or one way to go somewhere. `trailing` answers « when » or « how much ». */
export function FoodRow({
  food,
  title,
  detail,
  trailing,
  pressing = false,
  onPress,
}: {
  food?: FoodArt;
  title: string;
  detail?: string;
  /** Without it, the row shows that it leads somewhere. */
  trailing?: string;
  /** The date is close: `trailing` takes the color that says so. */
  pressing?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title, detail, trailing].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {food ? <FoodDot food={food} /> : null}
      <View style={styles.rowText}>
        <Text style={[type.row, styles.ink]}>{title}</Text>
        {detail ? <Text style={[type.small, styles.muted]}>{detail}</Text> : null}
      </View>
      {trailing ? (
        <Text style={[type.label, styles.trailing, { color: pressing ? palette.soon : palette.muted }]}>{trailing}</Text>
      ) : (
        <Pictogram name="right" size={22} weight={3} />
      )}
    </Pressable>
  );
}

export type NoticeTone = 'alert' | 'good' | 'quiet';

const notices: Record<NoticeTone, { fill: string; text: string }> = {
  alert: { fill: palette.alertWash, text: palette.alertPressed },
  good: { fill: palette.goodWash, text: palette.goodText },
  quiet: { fill: palette.mist, text: palette.ink },
};

/** Something to know before acting. An alert is read aloud at once: it answers a gesture. */
export function Notice({ children, tone = 'alert' }: { children: string; tone?: NoticeTone }) {
  const skin = notices[tone];

  return (
    <View
      accessible
      accessibilityLabel={children}
      accessibilityRole={'alert' === tone ? 'alert' : undefined}
      accessibilityLiveRegion={'alert' === tone ? 'assertive' : 'none'}
      style={[styles.notice, { backgroundColor: skin.fill }]}
    >
      <Text style={[type.label, { color: skin.text }]}>{children}</Text>
    </View>
  );
}

/**
 * A question that stops everything, from the bottom of the screen. The back
 * gesture and a tap outside both mean « no ».
 */
export function Dialog({
  visible,
  title,
  onDismiss,
  children,
}: {
  visible: boolean;
  title: string;
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} accessibilityLabel="Fermer" accessibilityRole="button" />
        <View style={[styles.dialog, { paddingBottom: insets.bottom + space.xl }]} accessibilityViewIsModal>
          <ScrollView bounces={false} contentContainerStyle={styles.dialogContent} keyboardShouldPersistTaps="handled">
            <Text accessibilityRole="header" style={[type.dialog, styles.ink]}>
              {title}
            </Text>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  pressed: { opacity: 0.6 },

  page: { flex: 1 },
  scroll: { flexGrow: 1 },
  zone: { paddingHorizontal: gutter, paddingBottom: 28, gap: space.md },
  heroRoom: { height: 300 },
  sheet: {
    flexGrow: 1,
    paddingTop: 26,
    paddingHorizontal: gutter,
    gap: 14,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },

  row: { minHeight: 64, paddingVertical: space.xs, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowText: { flex: 1 },
  trailing: { flexShrink: 0, maxWidth: '40%', textAlign: 'right' },

  notice: { paddingVertical: 14, paddingHorizontal: 18, borderRadius: corner.field },

  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11, 42, 38, 0.62)' },
  dialog: {
    maxHeight: '88%',
    paddingTop: 28,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },
  dialogContent: { paddingHorizontal: gutter, gap: 14 },
});
