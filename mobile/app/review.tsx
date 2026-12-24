import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { api, ApiError, generateOperationKey } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import { createOperationKeys } from '../src/api/operationKeys';
import type { ReviewCandidate } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, Pair, TextLink } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, Lead, Notice, Screen, TopBar } from '../src/design/layout';
import { HeroPlate, Plate } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { palette, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { useSession } from '../src/session/SessionContext';
import { amountText, nameInSentence, nameOf, ofFood, placeAt } from '../src/stock/stockText';

/**
 * « Faire le point »: a few foods the cupboards are no longer sure of, one at a
 * time. The queue is read once, then shortens here: a food that was answered,
 * passed or muted never comes back during the visit.
 */
export default function ReviewScreen() {
  const router = useRouter();
  const { household, refresh } = useSession();
  const { commitWithUndo } = useFeedback();

  const [queue, setQueue] = useState<ReviewCandidate[] | null>(null);
  const [total, setTotal] = useState(0);
  /** Counted one by one: muting a kind of food shortens the queue without answering anything. */
  const [answered, setAnswered] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const { items } = await api.reviewQueue();
      setQueue(items);
      setTotal(items.length);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const next = useCallback(() => {
    setAnswered((count) => count + 1);
    setQueue((current) => (current ?? []).slice(1));
  }, []);

  /** Someone else acted on it meanwhile (409): it is up to date already, on to the next. */
  async function answer(gesture: string, action: (operationKey: string) => Promise<unknown>) {
    haptics.tap();
    setError(null);
    setBusy(gesture);
    try {
      await action(keys.keyFor(gesture));
      keys.succeeded(gesture);
      next();
    } catch (exception) {
      keys.failed(gesture, exception);
      if (exception instanceof ApiError && 409 === exception.status) next();
      else setError(loadFailureText(exception));
    } finally {
      setBusy(null);
    }
  }

  function mute(category: string) {
    if (!household || null === queue) return;
    haptics.removed();
    setError(null);

    const before = { queue, total };
    const kept = queue.filter(({ stockItem }) => stockItem.variant.category !== category);
    const putBack = () => {
      setQueue(before.queue);
      setTotal(before.total);
    };
    setQueue(kept);
    setTotal(total - (queue.length - kept.length));

    commitWithUndo({
      message: "Je ne demanderai plus ce genre d'aliment",
      commit: async () => {
        await api.updateHousehold(household.id, { mutedReviewCategories: [...household.mutedReviewCategories, category] });
        await refresh();
      },
      onUndo: putBack,
      onFailed: (message) => {
        putBack();
        setError(message);
      },
    });
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (null === queue) {
    if (null === failure) return <Waiting ground="green" />;
    return <Breakdown ground="green" title="Impossible de faire le point" message={failure} onRetry={() => void load()} onBack={close} />;
  }

  if (0 === queue.length) {
    return (
      <Screen
        ground="green"
        hero={<HeroPlate ground="green" dish="cutlery" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="green">Tout est à jour</BigTitle>
            <Lead ground="green">
              {answered > 0 ? "Merci. Le plat de ce soir sera d'autant plus juste." : "Je n'ai de doute sur aucun aliment."}
            </Lead>
          </>
        }
      >
        <Button label="Revenir à table" onPress={() => router.dismissTo('/today')} />
      </Screen>
    );
  }

  const [{ stockItem: item, reasons }] = queue;
  const { category } = item.variant;

  return (
    <Screen
      ground="green"
      top={
        <TopBar picto="close" onPress={close}>
          <Text style={[type.label, styles.ink]}>{`${Math.min(answered + 1, total)} sur ${total}`}</Text>
        </TopBar>
      }
      zone={
        <>
          <Plate ground="green" size={210} dish="empty" food={artFor(nameOf(item), Boolean(item.spice))} style={styles.plate} />
          <BigTitle ground="green" small>
            {item.spice || 'piece' === item.unit ? `${nameOf(item)} : encore ${item.spice ? 'là' : amountText(item)} ?` : `Encore ${amountText(item)} ${ofFood(nameInSentence(item))} ?`}
          </BigTitle>
          <Lead ground="green">{`${[placeAt(item.storageLocation), ...reasons.map(({ label }) => label)].join('. ')}.`}</Lead>
        </>
      }
    >
      {null !== error ? <Notice>{error}</Notice> : null}
      <Button
        label="Oui, toujours là"
        onPress={() => void answer(`${item.id}-yes`, (key) => api.confirmStockItem(item.id, key))}
        loading={`${item.id}-yes` === busy}
        disabled={null !== busy}
      />
      <Pair>
        <Button
          label="La moitié"
          kind="quiet"
          onPress={() => void answer(`${item.id}-half`, (key) => api.correct(item.id, { fillLevel: 'half' }, key, item.revision))}
          disabled={null !== busy}
        />
        <Button
          label="Presque rien"
          kind="quiet"
          onPress={() => void answer(`${item.id}-low`, (key) => api.correct(item.id, { fillLevel: 'almost_empty' }, key, item.revision))}
          disabled={null !== busy}
        />
      </Pair>
      <Button
        label="Il n'y en a plus"
        kind="quiet"
        onPress={() => void answer(`${item.id}-none`, (key) => api.consume(item.id, { mode: 'all' }, key))}
        disabled={null !== busy}
      />
      <View style={styles.links}>
        <TextLink
          label="Corriger précisément"
          onPress={() => {
            next();
            router.push(`/item/${item.id}/correct`);
          }}
        />
        <TextLink label="Passer" onPress={next} />
      </View>
      {category ? <TextLink label="Ne plus me demander ce genre d'aliment" onPress={() => mute(category)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  plate: { alignSelf: 'center' },
  links: { flexDirection: 'row', justifyContent: 'space-between' },
});
