import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import React, { useContext, useMemo, useRef, useState } from 'react';
import { Animated, Modal, Platform, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardRoom } from './KeyboardRoom';
import { FoodDot } from './Plate';
import type { FoodArt } from './art';
import { Pictogram, type Picto } from './icons';
import { corner, grounds, gutter, palette, space, textOn, touch, type, type Ground } from './tokens';
import { typeset } from './typeset';

/**
 * A screen: the colored zone that says one thing, then the white sheet that
 * holds what to do about it. The whole page scrolls as one, and the sheet always
 * reaches the bottom of the phone. The clock keeps a plain strip behind it: the
 * ground once the page has moved, white once the sheet is up there. So do the
 * buttons of the phone, when no tab bar stands behind them.
 */
/** What stands behind the clock while a page scrolls, and what follows its scroll. */
function useClockStrip(ground: Ground) {
  const insets = useSafeAreaInsets();
  const scrolled = useRef(new Animated.Value(0)).current;
  const [sheetTop, setSheetTop] = useState<number | null>(null);
  const follow = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrolled } } }], { useNativeDriver: 'web' !== Platform.OS }),
    [scrolled],
  );
  const appears = (from: number, to: number) =>
    scrolled.interpolate({ inputRange: [from, to], outputRange: [0, 1], extrapolate: 'clamp' });
  const reached = null === sheetTop ? null : Math.max(1, sheetTop - insets.top);

  const strip = (
    <>
      <Animated.View
        pointerEvents="none"
        style={[styles.strip, { height: insets.top, backgroundColor: grounds[ground].base, opacity: appears(0, 24) }]}
      />
      {null !== reached ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.strip, { height: insets.top, backgroundColor: palette.white, opacity: appears(reached - 1, reached) }]}
        />
      ) : null}
    </>
  );

  return { insets, follow, strip, setSheetTop };
}

export function Screen({
  ground,
  zone,
  hero,
  top,
  children,
}: {
  ground: Ground;
  /** What the screen says, on the colored ground. */
  zone: React.ReactNode;
  /** The big plate, behind the text: `<HeroPlate />`. The text then starts below it. */
  hero?: React.ReactNode;
  top?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { insets, follow, strip, setSheetTop } = useClockStrip(ground);
  const overTabBar = undefined !== useContext(BottomTabBarHeightContext);

  return (
    <View style={[styles.page, { backgroundColor: grounds[ground].base }]}>
      <KeyboardRoom>
        <Animated.ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          onScroll={follow}
          scrollEventThrottle={16}
        >
          {hero}
          <View style={[styles.zone, { paddingTop: insets.top + space.md }, !children && { paddingBottom: insets.bottom + space.xl }]}>
            {hero ? <View style={styles.heroRoom}>{top}</View> : top}
            {zone}
          </View>
          {children ? (
            <View
              onLayout={({ nativeEvent }) => setSheetTop(nativeEvent.layout.y)}
              style={[styles.sheet, { paddingBottom: insets.bottom + space.xl }]}
            >
              {children}
            </View>
          ) : null}
        </Animated.ScrollView>
      </KeyboardRoom>
      {strip}
      {overTabBar ? null : <SystemBarStrip color={children ? palette.white : grounds[ground].base} />}
    </View>
  );
}

const AnimatedSections = Animated.createAnimatedComponent(SectionList) as unknown as typeof SectionList;

/**
 * The same page for a list that may be long: it recycles its rows, and the sheet
 * is drawn row by row under the zone.
 */
export function ListScreen<Item, Section extends { title: string }>({
  ground,
  top,
  zone,
  sections,
  keyOf,
  renderItem,
  empty,
  footer,
  refreshing,
  onRefresh,
}: {
  ground: Ground;
  top?: React.ReactNode;
  zone: React.ReactNode;
  sections: Array<Section & { data: Item[] }>;
  keyOf: (item: Item) => string;
  renderItem: (item: Item, section: Section) => React.ReactElement;
  /** Instead of the rows, when there is none. */
  empty?: React.ReactNode;
  footer?: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const { insets, follow, strip, setSheetTop } = useClockStrip(ground);
  const overTabBar = undefined !== useContext(BottomTabBarHeightContext);

  return (
    <View style={[styles.page, { backgroundColor: palette.white }]}>
      {/* Pulled down on iOS, the page shows its own ground and not a white gap. Android does
          not pull: there it would only show as a hairline between two rows. */}
      {'ios' === Platform.OS ? <View style={[styles.behind, { backgroundColor: grounds[ground].base }]} /> : null}
      <KeyboardRoom>
        <AnimatedSections<Item, Section>
          sections={sections}
          keyExtractor={keyOf}
          onScroll={follow}
          scrollEventThrottle={16}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, paddingBottom: (overTabBar ? 0 : insets.bottom) + space.xl }}
          refreshControl={
            undefined === onRefresh ? undefined : (
              <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} progressViewOffset={insets.top} colors={[palette.ink]} tintColor={palette.ink} />
            )
          }
          ListHeaderComponent={
            <View onLayout={({ nativeEvent }) => setSheetTop(nativeEvent.layout.height - corner.sheet)} style={{ backgroundColor: grounds[ground].base }}>
              <View style={[styles.zone, { paddingTop: insets.top + space.md }]}>
                {top}
                {zone}
              </View>
              <View style={styles.listTop} />
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.listTitle}>{section.title ? <SectionTitle>{section.title}</SectionTitle> : null}</View>
          )}
          renderItem={({ item, section }) => <View style={styles.listRow}>{renderItem(item, section)}</View>}
          ListEmptyComponent={empty ? <View style={styles.listRow}>{empty}</View> : null}
          ListFooterComponent={footer ? <View style={styles.listRow}>{footer}</View> : null}
        />
      </KeyboardRoom>
      {strip}
      {overTabBar ? null : <SystemBarStrip color={palette.white} />}
    </View>
  );
}

/** Behind the buttons of the phone, so that no text scrolls between them. */
export function SystemBarStrip({ color }: { color: string }) {
  const insets = useSafeAreaInsets();

  return <View pointerEvents="none" style={[styles.bottomStrip, { height: insets.bottom, backgroundColor: color }]} />;
}

/** The way out of a screen that has no tab bar, and at most one thing on the other side. */
export function TopBar({
  picto = 'back',
  onPress,
  onNight = false,
  children,
}: {
  picto?: Extract<Picto, 'back' | 'close'>;
  onPress: () => void;
  /** Over a camera: the only dark ground. */
  onNight?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.top}>
      <Pressable
        onPress={onPress}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={'close' === picto ? 'Fermer' : 'Retour'}
        style={({ pressed }) => [styles.topButton, pressed && styles.pressed]}
      >
        <Pictogram name={picto} size={28} color={onNight ? palette.white : palette.ink} />
      </Pressable>
      {children}
    </View>
  );
}

/** Past this, a title in the largest size takes the whole zone: it steps down on its own. */
const LONG_TITLE = 30;
/** A name that is a sentence of its own: smaller again, so that the action stays in view. */
const VERY_LONG_TITLE = 58;
/** The models sometimes write a whole menu. */
const ENDLESS_TITLE = 82;

/** The size a name can take without pushing everything else away. */
export function titleSize(name: string, small = false) {
  if (name.length > ENDLESS_TITLE) return type.dialog;
  if (name.length > VERY_LONG_TITLE) return type.step;
  return small || name.length > LONG_TITLE ? type.title : type.hero;
}

/** The one sentence of the screen. It says what is true, not what the screen is called. */
export function BigTitle({ children, ground, small = false }: { children: string; ground: Ground; small?: boolean }) {
  return (
    <Text accessibilityRole="header" style={[titleSize(children, small), { color: textOn(ground) }]}>
      {typeset(children)}
    </Text>
  );
}

export function Lead({ children, ground }: { children: string; ground: Ground }) {
  return <Text style={[type.body, { color: textOn(ground) }]}>{typeset(children)}</Text>;
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[type.section, styles.ink, styles.sectionTitle]}>
      {typeset(children)}
    </Text>
  );
}

/** One food, or one way to go somewhere. `trailing` answers « when » or « how much ». */
export function FoodRow({
  food,
  title,
  detail,
  action,
  trailing,
  speech,
  pressing = false,
  onPress,
}: {
  food?: FoodArt;
  title: string;
  detail?: string;
  /** What a tap does, when it is not « open »: underlined after the detail. */
  action?: string;
  /** Without it, the row shows that it leads somewhere. */
  trailing?: string;
  /** What the screen reader says instead of the row, when the row is not a sentence. */
  speech?: string;
  /** The date is close: `trailing` takes the color that says so. */
  pressing?: boolean;
  /** Without it, the row only says something. */
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={undefined === onPress}
      accessibilityRole={undefined === onPress ? 'text' : 'button'}
      accessibilityLabel={speech ?? [title, detail, trailing, action].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.row, undefined === food && styles.plainRow, pressed && styles.pressed]}
    >
      {food ? <FoodDot food={food} /> : null}
      <View style={styles.rowText}>
        <Text style={[type.row, styles.ink]}>{typeset(title)}</Text>
        {detail || action ? (
          <Text style={[type.small, styles.muted]}>
            {undefined === detail ? null : typeset(detail)}
            {detail && action ? ' ' : ''}
            {action ? <Text style={styles.action}>{action}</Text> : null}
          </Text>
        ) : null}
      </View>
      {trailing ? (
        <Text style={[type.label, styles.trailing, { color: pressing ? palette.soon : palette.muted }]}>{trailing}</Text>
      ) : undefined !== onPress ? (
        <Pictogram name="right" size={22} weight={3} />
      ) : null}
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
      <Text style={[type.label, { color: skin.text }]}>{typeset(children)}</Text>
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
  onShow,
  children,
}: {
  visible: boolean;
  title: string;
  onDismiss: () => void;
  /** Once open: a field focused before that gets no keyboard on Android. */
  onShow?: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onShow={onShow} onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <KeyboardRoom>
          <View style={styles.dialogRoom}>
            <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} accessibilityLabel="Fermer" accessibilityRole="button" />
            <View style={[styles.dialog, { paddingBottom: insets.bottom + space.xl }]} accessibilityViewIsModal>
              <ScrollView bounces={false} contentContainerStyle={styles.dialogContent} keyboardShouldPersistTaps="handled">
                <Text accessibilityRole="header" style={[type.dialog, styles.ink]}>
                  {typeset(title)}
                </Text>
                {children}
              </ScrollView>
            </View>
          </View>
        </KeyboardRoom>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  /** A section belongs to what follows it, not to what comes before. */
  sectionTitle: { marginTop: 10 },
  pressed: { opacity: 0.6 },

  page: { flex: 1 },
  strip: { position: 'absolute', top: 0, left: 0, right: 0 },
  behind: { position: 'absolute', top: 0, left: 0, right: 0, height: '50%' },
  listTop: { height: corner.sheet, borderTopLeftRadius: corner.sheet, borderTopRightRadius: corner.sheet, backgroundColor: palette.white },
  listTitle: { paddingHorizontal: gutter, paddingBottom: space.sm, backgroundColor: palette.white },
  listRow: { paddingHorizontal: gutter, paddingBottom: space.md, backgroundColor: palette.white },
  bottomStrip: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  scroll: { flexGrow: 1 },
  zone: { paddingHorizontal: gutter, paddingBottom: 28, gap: space.md },
  heroRoom: { height: 300, alignItems: 'flex-start' },
  top: { minHeight: touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  /** The arrow lines up with the text under it, its target does not shrink. */
  topButton: { width: touch, height: touch, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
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
  /** Without a drawing there is nothing to leave room for. */
  plainRow: { minHeight: touch, marginVertical: -space.xs },
  rowText: { flex: 1 },
  action: { color: palette.ink, textDecorationLine: 'underline' },
  trailing: { flexShrink: 0, maxWidth: '40%', textAlign: 'right' },

  notice: { paddingVertical: 14, paddingHorizontal: 18, borderRadius: corner.field },

  backdrop: { flex: 1, backgroundColor: 'rgba(11, 42, 38, 0.62)' },
  dialogRoom: { flex: 1, justifyContent: 'flex-end' },
  dialog: {
    maxHeight: '88%',
    paddingTop: 28,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },
  dialogContent: { paddingHorizontal: gutter, gap: 14 },
});
