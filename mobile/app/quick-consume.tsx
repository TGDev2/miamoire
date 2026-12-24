import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { api, generateOperationKey } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import { createOperationKeys } from '../src/api/operationKeys';
import type { StockItem } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, Field } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { Pictogram } from '../src/design/icons';
import { BigTitle, Lead, ListScreen, Notice, Screen, TopBar } from '../src/design/layout';
import { FoodDot, HeroPlate } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { corner, palette, space, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { parseQuantity } from '../src/recipes/usedFoods';
import { canTakeOne } from '../src/stock/StockRow';
import { amountText, matches, nameOf, oneLess, rowDetail } from '../src/stock/stockText';

/** One shows a food, the other finds any of them: enough to answer, short enough to read. */
const FOUND = 12;

/**
 * « Qu'avez-vous mangé ? » A yogurt, a bit of milk: what never starts from a recipe
 * and is forgotten if noting it takes more than two taps.
 */
export default function QuickMealScreen() {
  const router = useRouter();
  const { notify } = useFeedback();

  const [likely, setLikely] = useState<StockItem[] | null>(null);
  /** Read apart: the likely foods answer first, the whole cupboards are only for the search. */
  const [stock, setStock] = useState<StockItem[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needle, setNeedle] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const all = api.stockItems();
      all.then(({ items }) => setStock(items)).catch(() => undefined);
      const candidates = await api.quickConsumeCandidates();
      // Nothing opened lately: whether there is anything at all is worth the wait.
      if (0 === candidates.items.length) await all;
      setLikely(candidates.items.map(({ stockItem }) => stockItem));
      setOpenId((current) => current ?? candidates.items[0]?.stockItem.id ?? null);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const wanted = needle.trim();
  const found = useMemo(
    () => (stock ?? []).filter((item) => matches(item, { needle: wanted, location: null, day: null })).slice(0, FOUND),
    [stock, wanted],
  );
  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (null === likely) {
    if (null === failure) return <Waiting ground="coral" />;
    return <Breakdown title="Impossible de lire vos placards" message={failure} onRetry={() => void load()} onBack={close} />;
  }

  async function eat(item: StockItem, gesture: string, action: (operationKey: string) => Promise<unknown>) {
    haptics.tap();
    setError(null);
    setBusy(true);
    const place = `${item.id}:${gesture}`;
    try {
      await action(keys.keyFor(place));
      keys.succeeded(place);
      haptics.success();
      notify(`C'est noté : ${nameOf(item)}`);
      setOther(null);
      setOpenId(null);
      setNeedle('');
      await load();
    } catch (exception) {
      keys.failed(place, exception);
      setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  function eatOther(item: StockItem) {
    const quantity = parseQuantity(other ?? '');
    if (null === quantity || quantity <= 0) {
      setError('Dites-moi combien, même à peu près.');
      return;
    }
    void eat(item, `other-${quantity}`, (key) => api.consume(item.id, { mode: 'quantity', quantity }, key));
  }

  if (null !== stock && 0 === stock.length) {
    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="coral">Vos placards sont vides</BigTitle>
            <Lead ground="coral">{"Il n'y a rien à en retirer."}</Lead>
          </>
        }
      >
        <Button label="Revenir" onPress={close} />
      </Screen>
    );
  }

  const shown = '' === wanted ? likely : found;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <ListScreen<StockItem, { title: string }>
        ground="coral"
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="coral" small>
              {"Qu'avez-vous mangé ?"}
            </BigTitle>
            <Field label="Chercher un aliment" value={needle} onChangeText={setNeedle} autoCorrect={false} onGround />
          </>
        }
        sections={shown.length > 0 ? [{ title: '' === wanted ? 'Sans doute' : 'Dans vos placards', data: shown }] : []}
        keyOf={({ id }) => id}
        renderItem={(item) => {
          const open = item.id === openId;
          const { request } = oneLess(item);

          return (
            <View style={open && styles.open}>
              <Pressable
                onPress={() => {
                  haptics.select();
                  setOpenId(open ? null : item.id);
                  setOther(null);
                  setError(null);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${nameOf(item)}, ${rowDetail(item)}`}
                accessibilityState={{ expanded: open }}
                style={styles.row}
              >
                <FoodDot food={artFor(nameOf(item), Boolean(item.spice))} fill={open ? palette.white : palette.mist} />
                <View style={styles.flex}>
                  <Text style={[type.row, styles.ink]}>{nameOf(item)}</Text>
                  <Text style={[type.small, styles.muted]}>{rowDetail(item)}</Text>
                </View>
                <Pictogram name={open ? 'down' : 'right'} size={22} weight={3} />
              </Pressable>
              {open ? (
                <View style={styles.answers}>
                  {canTakeOne(item) ? (
                    <Button
                      label={item.isDiscreteUnit ? 'Un seul' : 'Un paquet'}
                      onPress={() => void eat(item, 'one', (key) => api.consume(item.id, request, key))}
                      disabled={busy}
                      style={styles.answer}
                    />
                  ) : null}
                  <Button
                    label="Il en reste la moitié"
                    kind="white"
                    onPress={() => void eat(item, 'half', (key) => api.correct(item.id, item.spice ? { spiceLevel: 'half' } : { fillLevel: 'half' }, key, item.revision))}
                    disabled={busy}
                    style={styles.answer}
                  />
                  <Button
                    label="Tout"
                    kind="white"
                    onPress={() => void eat(item, 'all', (key) => api.consume(item.id, { mode: 'all' }, key))}
                    disabled={busy}
                    style={styles.answer}
                  />
                  {item.spice ? null : (
                    <Button label="Autre quantité" kind="white" onPress={() => setOther(null === other ? '' : null)} disabled={busy} style={styles.answer} />
                  )}
                  {null !== other ? (
                    <View style={styles.other}>
                      <Field
                        label={'piece' === item.unit ? `Combien, sur ${amountText(item)} ?` : `Combien, en ${item.unitLabel} ?`}
                        value={other}
                        keyboardType="decimal-pad"
                        autoFocus
                        onGround
                        onChangeText={setOther}
                      />
                      <Button label="Enregistrer" onPress={() => eatOther(item)} loading={busy} />
                    </View>
                  ) : null}
                  {null !== error ? <Notice>{error}</Notice> : null}
                </View>
              ) : null}
            </View>
          );
        }}
        empty={
          <Text style={[type.body, styles.ink]}>
            {'' === wanted
              ? "Rien n'a été entamé récemment. Cherchez l'aliment par son nom."
              : null === stock
                ? 'Je cherche dans vos placards…'
                : `Je n'ai pas de « ${wanted} » dans vos placards.`}
          </Text>
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  open: { marginHorizontal: -10, padding: 10, borderRadius: corner.card, backgroundColor: palette.mist },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: space.sm },
  answer: { flexGrow: 1, flexBasis: '45%' },
  other: { width: '100%', gap: 10 },
});
