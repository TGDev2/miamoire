import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, ApiError } from '../../src/api/client';
import { loadFailureText } from '../../src/api/loadFailure';
import type { InventoryIngredient, Reference, ShoppingAdvisorCandidate, ShoppingListItem, Unit } from '../../src/api/types';
import { useFeedback } from '../../src/components/Feedback';
import { Button, Choices, Field, RoundButton } from '../../src/design/controls';
import { artFor } from '../../src/design/foods';
import { Pictogram } from '../../src/design/icons';
import { BigTitle, Dialog, FoodRow, Lead, Notice, Screen, SectionTitle } from '../../src/design/layout';
import { HeroPlate } from '../../src/design/Plate';
import { Breakdown, Waiting } from '../../src/design/states';
import { palette, space, touch, type } from '../../src/design/tokens';
import { listText } from '../../src/dinner/tonight';
import * as haptics from '../../src/haptics';
import { foodName } from '../../src/recipes/foodName';
import { parseQuantity } from '../../src/recipes/usedFoods';
import { products } from '../../src/shopping/basketText';
import { adviceName, inOrder, isLow, itemAmount, leftText, notWorthBuying } from '../../src/shopping/listText';
import { useShoppingSession } from '../../src/shopping/ShoppingSessionContext';
import { countedAs } from '../../src/stock/unitWords';

const ADVICE_SHOWN = 3;

/**
 * The shopping list of the household. It is read in a shop, with one hand and a
 * bad network: ticking answers at once, and nothing moves under the finger.
 */
export default function ShoppingListScreen() {
  const router = useRouter();
  const { commitWithUndo } = useFeedback();
  const { addListLines } = useShoppingSession();

  const [items, setItems] = useState<ShoppingListItem[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<ShoppingAdvisorCandidate[]>([]);
  const [stock, setStock] = useState<InventoryIngredient[]>([]);
  const [adding, setAdding] = useState(false);

  /** Taken off here, not yet on the server: a list read meanwhile must not bring them back. */
  const leaving = useRef(new Set<string>());
  /** Ticks on their way: they are truer than a list read before they arrived. */
  const ticking = useRef(new Map<string, boolean>());

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const { items: read } = await api.shoppingList();
      setItems(
        inOrder(
          read
            .filter(({ id }) => !leaving.current.has(id))
            .map((item) => ({ ...item, checked: ticking.current.get(item.id) ?? item.checked })),
        ),
      );
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setError(null);
      void load();
      // A help, never a condition: the list opens without waiting for it.
      Promise.all([api.shoppingAdvisor(), api.inventory()])
        .then(([{ items: found }, { ingredients }]) => {
          setAdvice(found);
          setStock(ingredients);
        })
        .catch(() => undefined);
    }, [load]),
  );

  const show = (id: string, checked: boolean) =>
    setItems((current) => (current ?? []).map((item) => (item.id === id ? { ...item, checked } : item)));

  async function tick(item: ShoppingListItem) {
    const checked = !item.checked;
    haptics.select();
    setError(null);
    ticking.current.set(item.id, checked);
    show(item.id, checked);

    try {
      await api.toggleShoppingListItem(item.id, checked);
    } catch (exception) {
      if (exception instanceof ApiError && 404 === exception.status) {
        // Someone else took it off meanwhile.
        setItems((current) => (current ?? []).filter(({ id }) => id !== item.id));
      } else if (ticking.current.get(item.id) === checked) {
        haptics.failure();
        show(item.id, !checked);
        setError(`${foodName(item.label)} n'est pas ${checked ? 'coché' : 'décoché'}. ${loadFailureText(exception)}`);
      }
    } finally {
      if (ticking.current.get(item.id) === checked) ticking.current.delete(item.id);
    }
  }

  function remove(item: ShoppingListItem) {
    haptics.removed();
    setError(null);
    leaving.current.add(item.id);
    const before = items;
    setItems((current) => (current ?? []).filter(({ id }) => id !== item.id));

    const putBack = () => {
      leaving.current.delete(item.id);
      setItems((current) => {
        if (null === current || current.some(({ id }) => id === item.id)) return current;
        // Where it was, among those still there.
        const order = new Map((before ?? []).map(({ id }, position) => [id, position]));
        const place = current.findIndex(({ id }) => (order.get(id) ?? -1) > (order.get(item.id) ?? 0));
        return -1 === place ? [...current, item] : [...current.slice(0, place), item, ...current.slice(place)];
      });
    };

    commitWithUndo({
      message: `Retiré : ${foodName(item.label)}`,
      commit: async () => {
        try {
          await api.deleteShoppingListItem(item.id);
        } catch (exception) {
          // Already gone: what was wanted.
          if (!(exception instanceof ApiError && 404 === exception.status)) throw exception;
        }
        leaving.current.delete(item.id);
      },
      onUndo: putBack,
      onFailed: putBack,
    });
  }

  if (null === items) {
    if (null === failure) return <Waiting ground="lilac" label="Je sors votre liste" />;
    return <Breakdown ground="lilac" title="Impossible d'ouvrir votre liste" message={failure} onRetry={() => void load()} />;
  }

  const bought = items.filter(({ checked }) => checked);
  const allBought = items.length > 0 && bought.length === items.length;
  const stockOf = (candidate: ShoppingAdvisorCandidate) => stock.find(({ variantId }) => variantId === candidate.variant.id);
  const enough = notWorthBuying(advice);
  const low = advice.filter((candidate) => isLow(candidate) && null === candidate.existingShoppingListItemId);

  function putAway() {
    addListLines(bought);
    router.push('/shopping-review');
  }

  const dialog = (
    <AddDialog
      visible={adding}
      onDismiss={() => setAdding(false)}
      onAdded={(added) =>
        // On top, where one looks; an item already there takes its place back unticked.
        setItems((current) => [...added, ...(current ?? []).filter(({ id }) => !added.some((item) => item.id === id))])
      }
    />
  );

  if (0 === items.length) {
    return (
      <Screen
        ground="lilac"
        hero={<HeroPlate ground="lilac" />}
        zone={
          <>
            <BigTitle ground="lilac">Rien à acheter</BigTitle>
            <Lead ground="lilac">Ce qui manque à vos recettes viendra se mettre ici.</Lead>
          </>
        }
      >
        <Button label="Ajouter quelque chose" onPress={() => setAdding(true)} />
        <Button label="Vérifier avant de partir" kind="quiet" onPress={() => router.push('/shopping-advisor')} />
        {dialog}
      </Screen>
    );
  }

  return (
    <Screen
      ground="lilac"
      zone={
        <>
          <View style={styles.head}>
            <BigTitle ground="lilac" small>
              Courses
            </BigTitle>
            {/* Beside the title: under a long list, one would scroll past it all to add. */}
            <Button label="Ajouter" kind="white" hint="Ajouter à la liste" onPress={() => setAdding(true)} style={styles.add} />
          </View>
          <View style={styles.list}>
            {items.map((item) => (
              <ListLine key={item.id} item={item} onTick={() => void tick(item)} onRemove={() => remove(item)} />
            ))}
          </View>
          {null !== error || null !== failure ? <Notice>{error ?? failure ?? ''}</Notice> : null}
        </>
      }
    >
      {allBought ? (
        <>
          <SectionTitle>Tout y est</SectionTitle>
          <Text style={[type.body, styles.ink]}>
            {1 === bought.length
              ? 'De retour à la maison ? Je peux le ranger avec vous.'
              : `De retour à la maison ? Je peux ranger ces ${products(bought.length)} d'un coup.`}
          </Text>
          <Button label="Ranger mes courses" onPress={putAway} />
        </>
      ) : bought.length > 0 ? (
        <Button
          label={`Ranger ${1 === bought.length ? 'le produit pris' : `les ${bought.length} déjà pris`}`}
          kind="quiet"
          onPress={putAway}
        />
      ) : null}

      {enough.length > 0 ? (
        <>
          <View style={styles.adviceTitle}>
            <SectionTitle>{"Pas la peine d'en racheter"}</SectionTitle>
          </View>
          {enough.slice(0, ADVICE_SHOWN).map((candidate) => (
            <FoodRow
              key={candidate.variant.id}
              food={artFor(adviceName(candidate))}
              title={adviceName(candidate)}
              detail={items.some(({ id }) => id === candidate.existingShoppingListItemId) ? 'Sur votre liste' : undefined}
              trailing={leftText(stockOf(candidate)) || undefined}
              onPress={() => router.push('/shopping-advisor')}
            />
          ))}
        </>
      ) : null}
      <FoodRow
        title={low.length > 0 ? 'Bientôt fini chez vous' : 'Vérifier avant de partir'}
        detail={low.length > 0 ? sentence(listText(low.slice(0, ADVICE_SHOWN).map(adviceName))) : 'Ce que vous avez déjà, ce qui va manquer'}
        onPress={() => router.push('/shopping-advisor')}
      />
      <FoodRow title="On en a déjà ?" detail="Montrez-moi un produit en rayon" onPress={() => router.push('/shopping-check')} />
      {dialog}
    </Screen>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A round to tick, wide enough for a thumb: the whole line ticks, the cross takes off. */
function ListLine({ item, onTick, onRemove }: { item: ShoppingListItem; onTick: () => void; onRemove: () => void }) {
  const name = foodName(item.label);
  const amount = itemAmount(item);

  return (
    <View style={styles.line}>
      <Pressable
        onPress={onTick}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.checked }}
        accessibilityLabel={[name, amount].filter(Boolean).join(', ')}
        style={({ pressed }) => [styles.tick, pressed && styles.pressed]}
      >
        <View style={[styles.round, item.checked && styles.roundOn]}>
          {item.checked ? <Pictogram name="check" size={24} color={palette.white} weight={3.4} /> : null}
        </View>
        <Text style={[styles.name, item.checked && styles.taken]}>{name}</Text>
        {'' !== amount ? <Text style={[type.label, styles.ink]}>{amount}</Text> : null}
      </Pressable>
      <RoundButton picto="close" label={`Retirer ${name} de la liste`} size={touch} fill="transparent" onPress={onRemove} style={styles.cross} />
    </View>
  );
}

/** « Il vous faut »: stays open, one rarely thinks of a single thing. */
function AddDialog({
  visible,
  onDismiss,
  onAdded,
}: {
  visible: boolean;
  onDismiss: () => void;
  onAdded: (items: ShoppingListItem[]) => void;
}) {
  const [reference, setReference] = useState<Reference | null>(null);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<Unit>('piece');
  const [added, setAdded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = useRef<TextInput>(null);

  useEffect(() => {
    if (!visible) return undefined;
    setAdded(null);
    setError(null);
    if (null !== reference) return undefined;

    let left = false;
    api
      .reference()
      .then((found) => left || setReference(found))
      .catch(() => undefined);
    return () => {
      left = true;
    };
  }, [visible, reference]);

  async function add() {
    const label = name.trim();
    const amount = '' === quantity.trim() ? null : parseQuantity(quantity);
    if ('' === label) {
      setError("Dites-moi d'abord ce qu'il vous faut.");
      return;
    }
    if ('' !== quantity.trim() && !((amount ?? 0) > 0)) {
      setError("Je n'arrive pas à lire cette quantité.");
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const { items } = await api.addShoppingListItems([{ label, quantity: amount ?? undefined, unit }]);
      haptics.success();
      onAdded(items);
      setAdded(foodName(label));
      setName('');
      setQuantity('');
      setUnit('piece');
    } catch (exception) {
      setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog visible={visible} title="Il vous faut" onDismiss={onDismiss} onShow={() => what.current?.focus()}>
      {null !== added ? <Notice tone="good">{`${added} : c'est sur la liste.`}</Notice> : null}
      <Field
        ref={what}
        label="Quoi ?"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(null);
        }}
        placeholder="Pain, œufs, farine"
        returnKeyType="done"
        onSubmitEditing={() => void add()}
      />
      <Field
        label="Combien ?"
        value={quantity}
        onChangeText={(text) => {
          setQuantity(text);
          setError(null);
        }}
        placeholder="Facultatif"
        keyboardType="decimal-pad"
      />
      {'' !== quantity.trim() && null !== reference ? (
        <Choices options={reference.units.map(countedAs)} selected={[unit]} onPress={(value) => setUnit(value as Unit)} />
      ) : null}
      {null !== error ? <Notice>{error}</Notice> : null}
      <Button label="Ajouter" onPress={() => void add()} loading={busy} />
      <Button label="Fermer" kind="quiet" onPress={onDismiss} />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  pressed: { opacity: 0.6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  add: { minHeight: touch, borderRadius: touch / 2, paddingHorizontal: 22 },
  list: { gap: space.xs },
  line: { flexDirection: 'row', alignItems: 'center' },
  tick: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: space.md },
  round: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.white },
  roundOn: { backgroundColor: palette.ink },
  name: { ...type.section, flex: 1, color: palette.ink },
  taken: { textDecorationLine: 'line-through', opacity: 0.7 },
  cross: { marginRight: -12 },
  adviceTitle: { marginTop: space.xs },
});
