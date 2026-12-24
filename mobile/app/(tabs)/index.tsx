import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, generateOperationKey } from '../../src/api/client';
import { loadFailureText } from '../../src/api/loadFailure';
import { createOperationKeys } from '../../src/api/operationKeys';
import type { Reference, StockItem } from '../../src/api/types';
import { useFeedback } from '../../src/components/Feedback';
import { Button, Choices, RoundButton, TextLink } from '../../src/design/controls';
import { artFor } from '../../src/design/foods';
import { Pictogram } from '../../src/design/icons';
import { BigTitle, Lead, ListScreen, Notice, Screen, TopBar } from '../../src/design/layout';
import { HeroPlate, Plate } from '../../src/design/Plate';
import { Breakdown, CupboardsWaiting } from '../../src/design/states';
import { gutter, palette, space, touch, type } from '../../src/design/tokens';
import * as haptics from '../../src/haptics';
import { resyncExpiryAlerts } from '../../src/notifications/useExpiryAlerts';
import { removals, useRemovals } from '../../src/stock/removals';
import { StockRow } from '../../src/stock/StockRow';
import { capital, dateText, eatFirst, groupStock, matches, nameOf, oneLess, pastDate, placeName, weekAhead } from '../../src/stock/stockText';

const EVERYWHERE = 'everywhere';

/**
 * « Placards »: what to eat first on plates, then everything, from what presses to
 * what waits. The magnifier opens the same list with its filters.
 */
export default function CupboardsScreen() {
  const router = useRouter();
  const { commitWithUndo } = useFeedback();
  const { leaving, settled } = useRemovals();
  // One key per food for the quick removal: a retry after a failure where the server
  // may have written must not take a second one.
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  // The whole inventory, sorted and filtered here: a request per typed letter used to
  // let the answer of a short prefix land after the one of the whole word.
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [reference, setReference] = useState<Reference | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [searching, setSearching] = useState(false);
  const [needle, setNeedle] = useState('');
  const [location, setLocation] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [day, setDay] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [stock, ref] = await Promise.all([api.stockItems(), api.reference()]);
      setItems(stock.items);
      setReference(ref);
      setFailure(null);
      setError(null);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    } finally {
      setRefreshing(false);
    }
  }, []);

  // The stock changes from other screens, and other phones.
  useFocusEffect(
    useCallback(() => {
      void load();
      // From the whole inventory, never from the list on screen: a filter must not
      // cancel the alerts of the foods it hides.
      void resyncExpiryAlerts();
    }, [load]),
  );

  const read = useRef(settled);
  useEffect(() => {
    if (read.current === settled) return;
    read.current = settled;
    void load();
  }, [settled, load]);

  const leaveSearch = useCallback(() => {
    setSearching(false);
    setNeedle('');
    setLocation(null);
    setCategory(null);
    setDay(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!searching) return undefined;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        leaveSearch();
        return true;
      });
      return () => back.remove();
    }, [searching, leaveSearch]),
  );

  const present = useMemo(() => (items ?? []).filter(({ id }) => !leaving.has(id)), [items, leaving]);
  const shown = useMemo(
    () => (searching ? present.filter((item) => matches(item, { needle, location, category, day })) : present),
    [present, searching, needle, location, category, day],
  );
  const groups = useMemo(() => groupStock(shown), [shown]);
  const first = useMemo(() => eatFirst(present), [present]);
  const past = useMemo(() => pastDate(present), [present]);
  const week = useMemo(() => weekAhead(present), [present]);
  const now = new Date();

  const open = useCallback((item: StockItem) => router.push(`/item/${item.id}`), [router]);

  const takeOne = useCallback(
    (item: StockItem) => {
      haptics.removed();
      // Shown at once, written in five seconds: the list tells what one has just said.
      const { request, displayed } = oneLess(item);
      const show = (displayQuantity: number) =>
        setItems((current) => (current ?? []).map((entry) => (entry.id === item.id ? { ...entry, displayQuantity } : entry)));
      show(displayed);

      commitWithUndo({
        message: `Un de moins : ${nameOf(item)}`,
        commit: async () => {
          try {
            await api.consume(item.id, request, keys.keyFor(item.id));
            keys.succeeded(item.id);
            await load();
          } catch (exception) {
            keys.failed(item.id, exception);
            throw exception;
          }
        },
        onUndo: () => {
          keys.cancelled(item.id);
          show(item.displayQuantity);
        },
        onFailed: (message) => {
          show(item.displayQuantity);
          setError(message);
        },
      });
    },
    [commitWithUndo, keys, load],
  );

  if (null === items) {
    if (null === failure) return <CupboardsWaiting />;

    return (
      <Breakdown
        title="Impossible d'ouvrir vos placards"
        message={failure}
        onRetry={() => {
          setFailure(null);
          void load();
        }}
      />
    );
  }

  if (0 === items.length) {
    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" />}
        zone={
          <>
            <BigTitle ground="coral">Vos placards sont vides</BigTitle>
            <Lead ground="coral">{"Rangez vos premières courses, et le dîner s'invente tout seul."}</Lead>
          </>
        }
      >
        <Button label="Scanner mes courses" onPress={() => router.push('/(tabs)/scan')} />
        <Button label="Photographier un ticket" kind="quiet" onPress={() => router.push('/receipt')} />
        <Button label="Écrire à la main" kind="quiet" onPress={() => router.push('/add')} />
        <TextLink label="Voir ce qui est mis de côté" onPress={() => router.push('/set-aside')} />
      </Screen>
    );
  }

  const places = [
    { value: EVERYWHERE, label: 'Tout' },
    ...(['fridge', 'pantry', 'freezer'] as const).map((value) => ({ value, label: capital(placeName(value)) })),
  ];
  const kinds = (reference?.categories ?? []).filter((name) => present.some(({ variant }) => variant.category === name));
  const wanted = needle.trim();
  const filtered = '' !== wanted || null !== location || null !== category || null !== day;

  return (
    <ListScreen<StockItem, { title: string }>
      ground="coral"
      top={
        searching ? (
          <TopBar picto="close" onPress={leaveSearch} />
        ) : (
          <View style={styles.head}>
            <View style={styles.flex}>
              <BigTitle ground="coral" small>
                Placards
              </BigTitle>
            </View>
            <RoundButton picto="search" label="Chercher un aliment" size={touch} fill="transparent" onPress={() => setSearching(true)} />
            <RoundButton picto="home" label="Mon foyer" size={touch} fill="transparent" onPress={() => router.push('/profile')} />
          </View>
        )
      }
      zone={
        searching ? (
          <>
            <View style={styles.search}>
              <Pictogram name="search" size={26} />
              <TextInput
                value={needle}
                onChangeText={setNeedle}
                placeholder="Chercher un aliment"
                placeholderTextColor={palette.muted}
                accessibilityLabel="Chercher un aliment"
                autoFocus
                autoCorrect={false}
                returnKeyType="search"
                style={styles.input}
              />
              {'' !== needle ? (
                <RoundButton picto="close" label="Effacer" size={40} fill="transparent" onPress={() => setNeedle('')} />
              ) : null}
            </View>
            <Strip>
              <Choices
                onGround
                options={places}
                selected={[location ?? EVERYWHERE]}
                onPress={(value) => setLocation(EVERYWHERE === value || value === location ? null : value)}
              />
            </Strip>
            {kinds.length > 1 ? (
              <Strip>
                <Choices
                  onGround
                  options={kinds.map((name) => ({ value: name, label: name }))}
                  selected={null === category ? [] : [category]}
                  onPress={(value) => setCategory(value === category ? null : value)}
                />
              </Strip>
            ) : null}
            {null !== week ? <Week counts={week} selected={day} onSelect={(value) => setDay(value === day ? null : value)} /> : null}
          </>
        ) : first.length > 0 ? (
          <>
            <Text style={[type.button, styles.ink]}>À manger en premier</Text>
            <View style={styles.plates}>
              {first.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => open(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`${nameOf(item)}, ${dateText(item, now).text}`}
                  style={({ pressed }) => [styles.plate, pressed && styles.pressed]}
                >
                  <Plate ground="coral" size={104} dish="empty" food={artFor(nameOf(item))} />
                  <Text numberOfLines={2} style={[type.label, styles.ink, styles.center]}>
                    {nameOf(item)}
                  </Text>
                  <Text style={[type.small, styles.ink, styles.center]}>{dateText(item, now).text}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <Lead ground="coral">
            {0 === past
              ? 'Rien ne presse : tout peut attendre plus de deux semaines.'
              : `${past > 1 ? `${past} aliments ont` : 'Un aliment a'} passé ${past > 1 ? 'leur' : 'sa'} date. Le reste peut attendre plus de deux semaines.`}
          </Lead>
        )
      }
      sections={groups}
      keyOf={({ id }) => id}
      renderItem={(item, { title }) => (
        <StockRow item={item} now={now} grouped={'Au congélateur' === title} onOpen={open} onTakeOne={takeOne} />
      )}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load();
      }}
      empty={
        <View style={styles.nothing}>
          <Text style={[type.dialog, styles.ink]}>
            {'' !== wanted ? `Pas de « ${wanted} » ici` : filtered ? 'Rien de tel dans vos placards' : 'Vos placards sont vides'}
          </Text>
          <Button label="L'ajouter à la main" onPress={() => router.push('/add')} />
          <Button
            label="Chercher autre chose"
            kind="quiet"
            onPress={() => {
              leaveSearch();
              setSearching(true);
            }}
          />
        </View>
      }
      footer={
        <>
          {null !== error ? <Notice>{error}</Notice> : null}
          <TextLink label="Voir ce qui est mis de côté" onPress={() => router.push('/set-aside')} />
        </>
      }
    />
  );
}

/** One line that slides, rather than chips that push the list away. */
function Strip({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.strip} contentContainerStyle={styles.stripContent}>
      <View style={styles.oneLine}>{children}</View>
    </ScrollView>
  );
}

/** The seven days ahead, and how many foods fall due on each. */
function Week({ counts, selected, onSelect }: { counts: number[]; selected: number | null; onSelect: (day: number) => void }) {
  return (
    <View style={styles.week}>
      {counts.map((count, day) => {
        const date = new Date();
        date.setDate(date.getDate() + day);
        const long = 0 === day ? "aujourd'hui" : date.toLocaleDateString('fr-FR', { weekday: 'long' });
        const short = 0 === day ? 'Auj.' : capital(date.toLocaleDateString('fr-FR', { weekday: 'short' }));
        const on = selected === day;

        return (
          <Pressable
            key={day}
            onPress={() => onSelect(day)}
            disabled={0 === count}
            accessibilityRole="button"
            accessibilityLabel={`${long} : ${count} ${count > 1 ? 'aliments' : 'aliment'}`}
            accessibilityState={{ selected: on, disabled: 0 === count }}
            style={styles.day}
          >
            <View style={[styles.dayDot, 0 === count && styles.dayNone, on && styles.dayOn]}>
              <Text style={[type.button, { color: on ? palette.white : palette.ink }]}>{count > 0 ? count : ''}</Text>
            </View>
            <Text maxFontSizeMultiplier={1.1} style={[type.small, styles.ink]}>
              {short}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  center: { textAlign: 'center' },
  pressed: { opacity: 0.6 },

  head: { flexDirection: 'row', alignItems: 'center' },
  plates: { flexDirection: 'row', gap: space.sm },
  plate: { flex: 1, alignItems: 'center', gap: 2 },

  search: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: 20,
    paddingRight: space.sm,
    borderRadius: 30,
    backgroundColor: palette.white,
  },
  input: { flex: 1, minWidth: 0, ...type.body, color: palette.ink, paddingVertical: space.md },
  strip: { marginHorizontal: -gutter },
  stripContent: { paddingHorizontal: gutter },
  oneLine: { flexDirection: 'row' },

  week: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { alignItems: 'center', gap: space.xs, minWidth: 44 },
  dayDot: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.white },
  dayNone: { opacity: 0.35 },
  dayOn: { backgroundColor: palette.ink },

  nothing: { gap: space.md, paddingTop: space.sm },
});
