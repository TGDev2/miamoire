import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { api, generateOperationKey } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import { createOperationKeys } from '../src/api/operationKeys';
import type { CutQueueItem, ProductCutValue, Reference } from '../src/api/types';
import { Button, Choices } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, Dialog, Lead, Notice, Screen, TopBar } from '../src/design/layout';
import { HeroPlate, Plate } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { palette, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { foodName } from '../src/recipes/foodName';
import { isSameFood } from '../src/stock/useStockItem';

/**
 * The shape of the foods put away before one could give it, one at a time. It
 * belongs to the food: one answer holds for all of it, and for the next purchases.
 */
export default function CutsScreen() {
  const router = useRouter();
  const [reference, setReference] = useState<Reference | null>(null);
  const [queue, setQueue] = useState<CutQueueItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [picked, setPicked] = useState<ProductCutValue | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [same, setSame] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const [ref, { items }] = await Promise.all([api.reference(), api.cutQueue()]);
      setReference(ref);
      setQueue(items);
      setTotal(items.length);
      setPicked(items[0]?.suggestedCut ?? null);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function next() {
    const rest = (queue ?? []).slice(1);
    setAnswered((count) => count + 1);
    setQueue(rest);
    setPicked(rest[0]?.suggestedCut ?? null);
    setError(null);
    setSame(null);
  }

  async function save(entry: CutQueueItem, cut: ProductCutValue, merge = false) {
    const gesture = `${entry.stockItemId}:${cut}:${merge ? 'merge' : 'set'}`;
    setError(null);
    setSame(null);
    setBusy(true);
    try {
      await api.updateStockItem(entry.stockItemId, merge ? { cut, mergeIfExists: true } : { cut }, keys.keyFor(gesture));
      keys.succeeded(gesture);
      haptics.success();
      next();
    } catch (exception) {
      keys.failed(gesture, exception);
      if (isSameFood(exception)) setSame(exception.message);
      else setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (null === queue || null === reference) {
    if (null === failure) return <Waiting ground="yellow" />;
    return <Breakdown ground="yellow" title="Impossible de lire vos aliments" message={failure} onRetry={() => void load()} onBack={close} />;
  }

  if (0 === queue.length) {
    return (
      <Screen
        ground="yellow"
        hero={<HeroPlate ground="yellow" dish="cutlery" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="yellow">{answered > 0 ? "C'est noté pour toujours" : 'Je connais toutes les formes'}</BigTitle>
            <Lead ground="yellow">{answered > 0 ? "Je m'en souviendrai à vos prochains achats." : "Il n'y a rien à préciser."}</Lead>
          </>
        }
      >
        <Button label="Revenir à table" onPress={() => router.dismissTo('/today')} />
      </Screen>
    );
  }

  const [entry] = queue;
  const { variant } = entry;
  const name = foodName(variant.culinaryLabel);
  const options = reference.productCuts.filter(({ value }) => variant.plausibleCuts.includes(value));
  const usual = reference.productCuts.find(({ value }) => value === entry.suggestedCut)?.label.toLowerCase();

  return (
    <Screen
      ground="yellow"
      top={
        <TopBar picto="close" onPress={close}>
          <Text style={[type.label, styles.ink]}>{`${answered + 1} sur ${total}`}</Text>
        </TopBar>
      }
      zone={
        <>
          <Plate ground="yellow" size={210} dish="empty" food={artFor(name)} style={styles.plate} />
          <BigTitle ground="yellow" small>
            {`${name} : sous quelle forme ?`}
          </BigTitle>
          <Lead ground="yellow">La cuisson en dépend : un morceau fin cuit en trois minutes, une pièce entière en vingt.</Lead>
        </>
      }
    >
      {null !== error ? <Notice>{error}</Notice> : null}
      <Choices options={options} selected={null === picked ? [] : [picked]} onPress={setPicked} />
      {undefined !== usual ? (
        <Text style={[type.small, styles.muted]}>
          {'household' === entry.suggestedCutSource ? `D'habitude, chez vous : ${usual}.` : `Sans doute : ${usual}.`}
        </Text>
      ) : null}
      <Button label="C'est ça" onPress={() => null !== picked && void save(entry, picked)} disabled={null === picked} loading={busy} />
      <Button label="Je ne sais pas" kind="quiet" onPress={next} disabled={busy} />

      <Dialog visible={null !== same} title="Vous l'avez déjà" onDismiss={() => setSame(null)}>
        <Text style={[type.body, styles.ink]}>{same}</Text>
        <Button label="Réunir les deux" onPress={() => null !== picked && void save(entry, picked, true)} />
        <Button label="Garder séparés" kind="quiet" onPress={() => setSame(null)} />
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  plate: { alignSelf: 'center' },
});
