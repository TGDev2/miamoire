import DateTimePicker from '@react-native-community/datetimepicker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';

import { api } from '../../../src/api/client';
import type { Reference, StockItem } from '../../../src/api/types';
import { useFeedback } from '../../../src/components/Feedback';
import { Button, Choices, Field } from '../../../src/design/controls';
import { BigTitle, Notice, Screen, SectionTitle, TopBar } from '../../../src/design/layout';
import { Breakdown, Waiting } from '../../../src/design/states';
import { palette, type } from '../../../src/design/tokens';
import { daysUntil, isoDay, whenText } from '../../../src/dinner/tonight';
import { frenchNumber } from '../../../src/recipes/quantity';
import { parseQuantity } from '../../../src/recipes/usedFoods';
import { FoodGone } from '../../../src/stock/FoodGone';
import { nameOf } from '../../../src/stock/stockText';
import { useStockItem } from '../../../src/stock/useStockItem';

function inDays(count: number): string {
  const date = new Date();
  date.setDate(date.getDate() + count);
  return isoDay(date);
}

const NEAR = [
  { value: '1', label: 'Demain' },
  { value: '3', label: 'Dans 3 jours' },
  { value: '7', label: 'Dans 1 semaine' },
  { value: '30', label: 'Dans 1 mois' },
];
const OTHER = 'other';

type NewDate = { kind: 'day'; day: string } | { kind: 'estimate' } | { kind: 'none' };
type Pack = 'closed' | 'open' | 'resealed';

const packOf = (item: StockItem): Pack => (item.isPackageResealed ? 'resealed' : item.isOpened ? 'open' : 'closed');

/** What was wrongly noted: the date, what is left, the state of the pack. One button saves it all. */
export default function CorrectScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { notify } = useFeedback();
  const { current, error, setError, busy, run, load } = useStockItem(id);

  const [reference, setReference] = useState<Reference | null>(null);
  const [date, setDate] = useState<NewDate | null>(null);
  const [picking, setPicking] = useState(false);
  const [level, setLevel] = useState<string | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [pack, setPack] = useState<Pack | null>(null);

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

  if ('loading' === current.state) return <Waiting ground="green" />;
  if ('gone' === current.state) return <FoodGone />;
  if ('failed' === current.state) {
    return <Breakdown title="Impossible d'ouvrir cet aliment" message={current.message} onRetry={() => void load()} onBack={back} />;
  }

  const { item } = current;
  const written = item.expirationDate?.slice(0, 10) ?? null;
  const chosenDay = null === date ? written : 'day' === date.kind ? date.day : null;
  const near = NEAR.find(({ value }) => inDays(Number(value)) === chosenDay)?.value;
  const further = null !== chosenDay && undefined === near;
  /** The year only when the month alone could mean two of them. */
  const longDate = (iso: string) => {
    const days = daysUntil(iso, new Date());
    const text = whenText(Math.max(7, days), iso);
    return days > 300 || days < -300 ? `${text} ${iso.slice(0, 4)}` : text;
  };

  const unit = 'piece' === item.unit ? 'nombre' : item.unitLabel;
  const nowPack = packOf(item);
  const packs: Array<{ value: Pack; label: string }> = [
    { value: 'closed', label: 'Jamais ouvert' },
    { value: 'open', label: 'Entamé' },
    ...('closed' === nowPack ? [] : [{ value: 'resealed' as const, label: 'Refermé' }]),
  ];

  async function save() {
    const quantity = null === amount ? null : parseQuantity(amount);
    if (null !== amount && null === quantity) {
      setError("Je n'arrive pas à lire cette quantité.");
      return;
    }

    // Three gestures for the server, each with its own key: tried again after a cut,
    // those already written are recognised and only the rest is done.
    const failed = await run('correct', async (key) => {
      let revision = item.revision;
      if (null !== date) {
        const body = 'estimate' === date.kind ? { estimateExpiration: true } : { expirationDate: 'day' === date.kind ? date.day : null };
        ({ revision } = await api.updateStockItem(id, body, `${key}-d`));
      }
      if (null !== pack && pack !== nowPack) {
        ({ revision } = 'closed' === pack ? await api.cancelOpening(id, `${key}-p`) : await api.setOpened(id, 'open' === pack, `${key}-p`));
      }
      if (null !== level) await api.correct(id, { fillLevel: level }, `${key}-q`, revision);
      else if (null !== quantity) await api.correct(id, { quantity }, `${key}-q`, revision);
    });
    if (null !== failed) return;
    notify("C'est corrigé");
    back();
  }

  const changed = null !== date || null !== level || null !== amount || (null !== pack && pack !== nowPack);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground="green"
        top={<TopBar picto="close" onPress={back} />}
        zone={
          <BigTitle ground="green" small>
            {`Corriger : ${nameOf(item)}`}
          </BigTitle>
        }
      >
        {null !== error ? <Notice>{error}</Notice> : null}

        <SectionTitle>À manger avant</SectionTitle>
        <Choices
          options={[...NEAR, { value: OTHER, label: further && null !== chosenDay ? longDate(chosenDay) : 'Autre date' }]}
          selected={undefined !== near ? [near] : further ? [OTHER] : []}
          onPress={(value) => (OTHER === value ? setPicking(true) : setDate({ kind: 'day', day: inDays(Number(value)) }))}
        />
        <Choices
          options={[
            { value: 'estimate', label: 'Pas de date écrite : estimez' },
            { value: 'none', label: 'Aucune date' },
          ]}
          selected={null !== date && 'day' !== date.kind ? [date.kind] : null === date && null === written ? ['none'] : []}
          onPress={(value) => setDate({ kind: value as 'estimate' | 'none' })}
        />
        {picking ? (
          <DateTimePicker
            value={null === chosenDay ? new Date() : new Date(`${chosenDay}T12:00:00`)}
            mode="date"
            onChange={(event, selected) => {
              setPicking(false);
              if ('set' === event.type && selected) setDate({ kind: 'day', day: isoDay(selected) });
            }}
          />
        ) : null}

        {item.spice ? null : (
          <>
            <SectionTitle>{"Ce qu'il en reste"}</SectionTitle>
            {reference ? (
              <Choices
                options={reference.fillLevels}
                selected={null === level ? [] : [level]}
                onPress={(value) => {
                  setLevel(value === level ? null : value);
                  setAmount(null);
                }}
              />
            ) : null}
            <Field
              label={`Ou précisément, en ${unit}`}
              value={amount ?? (null === level ? frenchNumber(item.remainingQuantity) : '')}
              keyboardType="decimal-pad"
              selectTextOnFocus
              onChangeText={(value) => {
                setLevel(null);
                setAmount(value);
              }}
            />
          </>
        )}

        {item.spice || 'fresh' === item.variant.nature ? null : (
          <>
            <SectionTitle>Le paquet</SectionTitle>
            <Choices options={packs} selected={[pack ?? nowPack]} onPress={setPack} />
            {'closed' === pack && 'closed' !== nowPack ? (
              <Text style={[type.small, styles.muted]}>{"Seulement s'il a été noté entamé par erreur."}</Text>
            ) : null}
          </>
        )}

        <Button label="Enregistrer" onPress={() => void save()} disabled={!changed} loading={'correct' === busy} />
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  muted: { color: palette.muted },
});
