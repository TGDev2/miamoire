import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';

import { api } from '../../../src/api/client';
import type { ProductCutValue, ProductTraitValue, Reference, StockItem } from '../../../src/api/types';
import { useFeedback } from '../../../src/components/Feedback';
import { Button, Choices, Field } from '../../../src/design/controls';
import { BigTitle, Dialog, Notice, Screen, SectionTitle, TopBar } from '../../../src/design/layout';
import { Breakdown, Waiting } from '../../../src/design/states';
import { palette, type } from '../../../src/design/tokens';
import { frenchNumber } from '../../../src/recipes/quantity';
import { parseQuantity } from '../../../src/recipes/usedFoods';
import { FoodGone } from '../../../src/stock/FoodGone';
import { capital, placeName } from '../../../src/stock/stockText';
import { isSameFood, useStockItem } from '../../../src/stock/useStockItem';

interface Draft {
  name?: string;
  storageLocation?: StockItem['storageLocation'];
  nature?: StockItem['variant']['nature'];
  traits?: ProductTraitValue[];
  cut?: ProductCutValue | null;
}

/** « Compté : à l'unité », « en portions ». A weight keeps its symbol. */
const COUNTED: Readonly<Record<string, string>> = { piece: "à l'unité", portion: 'en portions' };

/** What the food is, for good: its name here, its place, its unit, its shape. */
export default function EditFoodScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { notify } = useFeedback();
  const { current, error, setError, busy, run, load } = useStockItem(id);

  const [reference, setReference] = useState<Reference | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  /** Another way of counting: between two families, only the household knows how many there are. */
  const [unit, setUnit] = useState<Reference['units'][number] | null>(null);
  const [recount, setRecount] = useState('');
  const [asking, setAsking] = useState(false);
  /** The food would become one already there: what the server says of it. */
  const [same, setSame] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    api
      .reference()
      .then((found) => left || setReference(found))
      .catch(() => undefined);
    return () => {
      left = true;
    };
  }, []);

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/item/${id}`));

  if ('loading' === current.state) return <Waiting ground="yellow" />;
  if ('gone' === current.state) return <FoodGone />;
  if ('failed' === current.state) {
    return <Breakdown ground="yellow" title="Impossible d'ouvrir cet aliment" message={current.message} onRetry={() => void load()} onBack={back} />;
  }

  const { item } = current;
  const { variant } = item;
  const name = draft.name ?? variant.name;
  const place = draft.storageLocation ?? item.storageLocation;
  const nature = draft.nature ?? variant.nature;
  const traits = draft.traits ?? variant.traits;
  const cut = undefined === draft.cut ? variant.cut : draft.cut;
  const change = (part: Draft) => setDraft((all) => ({ ...all, ...part }));

  const family = reference?.units.find(({ value }) => value === item.unit)?.family;
  const cuts = (reference?.productCuts ?? []).filter(({ value }) => variant.plausibleCuts.includes(value) || variant.cut === value);

  async function save(merge = false) {
    if ('' === name.trim()) {
      setError('Donnez-lui un nom.');
      return;
    }
    setSame(null);

    const failed = await run(merge ? 'merge' : 'edit', async (key) => {
      if (Object.keys(draft).length > 0) {
        await api.updateStockItem(id, { ...draft, ...(merge ? { mergeIfExists: true } : {}) }, `${key}-f`);
      }
      if (null !== unit) {
        const quantity = unit.family === family ? undefined : (parseQuantity(recount) ?? undefined);
        await api.changeUnit(id, unit.value as StockItem['unit'], quantity, `${key}-u`);
      }
    });

    if (isSameFood(failed)) {
      setSame(failed.message);
      return;
    }
    if (null !== failed) return;
    notify("C'est enregistré");
    back();
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground="yellow"
        top={<TopBar picto="close" onPress={back} />}
        zone={
          <BigTitle ground="yellow" small>
            Modifier la fiche
          </BigTitle>
        }
      >
        {null !== error ? <Notice>{error}</Notice> : null}

        <Field
          label="Son nom chez vous"
          value={name}
          onChangeText={(value) => change({ name: value })}
          hint={
            variant.catalogName && variant.catalogName !== variant.name
              ? `Sur l'emballage : ${variant.catalogName}. Les autres foyers ne voient pas votre nom.`
              : 'Les autres foyers ne voient pas ce nom.'
          }
        />

        <SectionTitle>Rangé où ?</SectionTitle>
        <Choices
          options={(['pantry', 'fridge', 'freezer'] as const).map((value) => ({ value, label: capital(placeName(value)) }))}
          selected={[place]}
          onPress={(value) => change({ storageLocation: value })}
        />

        {reference && !item.spice ? (
          <>
            <SectionTitle>Compté</SectionTitle>
            <Choices
              options={reference.units.map(({ value, label }) => ({ value, label: COUNTED[value] ?? `en ${label}` }))}
              selected={[unit?.value ?? item.unit]}
              onPress={(value) => {
                const next = reference.units.find((option) => option.value === value) ?? null;
                if (null === next || next.value === item.unit) {
                  setUnit(null);
                  return;
                }
                setUnit(next);
                if (next.family !== family) {
                  setRecount('');
                  setAsking(true);
                }
              }}
            />
          </>
        ) : null}

        {item.spice ? null : (
          <>
            <SectionTitle>{"C'est"}</SectionTitle>
            <Choices
              options={[
                { value: 'fresh', label: 'Un produit frais' },
                { value: 'packaged', label: 'Un produit emballé' },
              ]}
              selected={[nature]}
              onPress={(value) => change({ nature: value as Draft['nature'] })}
            />
          </>
        )}

        {reference && !item.spice ? (
          <>
            <SectionTitle>Il est</SectionTitle>
            <Choices
              options={reference.productTraits}
              selected={traits}
              onPress={(value) => change({ traits: traits.includes(value) ? traits.filter((trait) => trait !== value) : [...traits, value] })}
            />
          </>
        ) : null}

        {cuts.length > 0 ? (
          <>
            <SectionTitle>Sa forme</SectionTitle>
            <Text style={[type.small, styles.muted]}>La cuisson en dépend.</Text>
            <Choices options={cuts} selected={null === cut ? [] : [cut]} onPress={(value) => change({ cut: value === cut ? null : value })} />
          </>
        ) : null}

        <Button
          label="Enregistrer"
          onPress={() => void save()}
          disabled={0 === Object.keys(draft).length && null === unit}
          loading={'edit' === busy || 'merge' === busy}
        />
      </Screen>

      <Dialog
        visible={asking}
        title="Combien en reste-t-il ?"
        onDismiss={() => {
          setAsking(false);
          setUnit(null);
        }}
      >
        <Text style={[type.body, styles.ink]}>
          {`Vous en aviez ${frenchNumber(item.remainingQuantity)}${'piece' === item.unit ? '' : ` ${item.unitLabel}`} : je ne peux pas convertir à votre place.`}
        </Text>
        <Field label={'piece' === unit?.value ? 'Nombre' : 'portion' === unit?.value ? 'Nombre de portions' : `En ${unit?.label ?? ''}`} value={recount} keyboardType="decimal-pad" onChangeText={setRecount} />
        <Button label="C'est ça" disabled={!((parseQuantity(recount) ?? 0) > 0)} onPress={() => setAsking(false)} />
        <Button
          label="Annuler"
          kind="quiet"
          onPress={() => {
            setAsking(false);
            setUnit(null);
          }}
        />
      </Dialog>

      <Dialog visible={null !== same} title="Vous l'avez déjà" onDismiss={() => setSame(null)}>
        <Text style={[type.body, styles.ink]}>{same}</Text>
        <Button label="Réunir les deux" onPress={() => void save(true)} />
        <Button label="Garder séparés" kind="quiet" onPress={() => setSame(null)} />
      </Dialog>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
});
