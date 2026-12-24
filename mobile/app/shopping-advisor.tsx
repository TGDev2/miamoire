import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { api } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import type { InventoryIngredient, ProductVariant, ShoppingAdvisorCandidate } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, TextLink } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, FoodRow, Lead, Notice, Screen, TopBar } from '../src/design/layout';
import { HeroPlate, Plate } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { corner, grounds, palette, space, type } from '../src/design/tokens';
import { typeset } from '../src/design/typeset';
import * as haptics from '../src/haptics';
import { adviceGround, adviceName, adviceReason, adviceTitle, adviceTrust, isLow } from '../src/shopping/listText';

/**
 * « Avant de partir »: what is not worth buying, and what will run out. Each card
 * says why and how sure it is; the household decides.
 */
export default function ShoppingAdvisorScreen() {
  const router = useRouter();
  const { notify } = useFeedback();
  const [advice, setAdvice] = useState<ShoppingAdvisorCandidate[] | null>(null);
  const [stock, setStock] = useState<InventoryIngredient[]>([]);
  const [muted, setMuted] = useState<ProductVariant[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const [{ items }, inventory] = await Promise.all([api.shoppingAdvisor(), api.inventory().catch(() => null)]);
      setStock(inventory?.ingredients ?? []);
      setAdvice(items);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      api
        .mutedShoppingAdvice()
        .then(({ items }) => setMuted(items))
        .catch(() => undefined);
    }, [load]),
  );

  const drop = (candidate: ShoppingAdvisorCandidate) =>
    setAdvice((current) => (current ?? []).filter(({ variant }) => variant.id !== candidate.variant.id));

  async function run(candidate: ShoppingAdvisorCandidate, said: string, action: () => Promise<unknown>) {
    haptics.tap();
    setError(null);
    setBusy(candidate.variant.id);
    try {
      await action();
      drop(candidate);
      notify(said);
    } catch (exception) {
      setError(loadFailureText(exception));
    } finally {
      setBusy(null);
    }
  }

  const back = () => (router.canGoBack() ? router.back() : router.replace('/shopping-list'));
  const check = () => router.push('/shopping-check');

  if (null === advice) {
    if (null === failure) return <Waiting ground="lilac" label="Je regarde ce que vous avez" />;
    return <Breakdown ground="lilac" title="Impossible de regarder vos placards" message={failure} onRetry={() => void load()} onBack={back} />;
  }

  const silent =
    muted.length > 0 ? (
      <FoodRow
        title="Ce dont je ne parle plus"
        detail={`${muted.length} ${muted.length > 1 ? 'aliments' : 'aliment'}`}
        onPress={() => router.push('/shopping-muted')}
      />
    ) : null;

  if (0 === advice.length) {
    return (
      <Screen
        ground="lilac"
        hero={<HeroPlate ground="lilac" dish="cutlery" />}
        top={<TopBar onPress={back} />}
        zone={
          <>
            <BigTitle ground="lilac">Rien à signaler</BigTitle>
            <Lead ground="lilac">Vos placards ne contredisent pas votre liste. Bonnes courses !</Lead>
          </>
        }
      >
        <Button label="Voir ma liste" onPress={() => router.dismissTo('/shopping-list')} />
        <Button label="Vérifier un produit en rayon" kind="quiet" picto="camera" onPress={check} />
        {silent}
      </Screen>
    );
  }

  const now = new Date();

  return (
    <Screen
      ground="lilac"
      top={<TopBar onPress={back} />}
      zone={
        <>
          <BigTitle ground="lilac" small>
            Avant de partir
          </BigTitle>
          <Lead ground="lilac">Regardez ce que vous avez déjà.</Lead>
          <Button label="Vérifier un produit en rayon" kind="white" picto="camera" onPress={check} />
        </>
      }
    >
      {null !== error ? <Notice>{error}</Notice> : null}
      {advice.map((candidate) => {
        const { variant, existingShoppingListItemId: listed } = candidate;
        const ground = adviceGround(candidate);
        const name = adviceName(candidate);
        const waiting = null !== busy;

        return (
          <View key={variant.id} style={[styles.card, { backgroundColor: grounds[ground].base }]}>
            <View style={styles.head}>
              <Plate ground={ground} size={76} dish="empty" food={artFor(name)} />
              <Text accessibilityRole="header" style={[type.section, styles.flex]}>
                {typeset(adviceTitle(candidate))}
              </Text>
            </View>
            <Text style={[type.body, styles.ink]}>
              {typeset(adviceReason(candidate, stock.find(({ variantId }) => variantId === variant.id), now))}
              {null === listed ? '' : isLow(candidate) ? " C'est déjà sur votre liste." : " C'est pourtant sur votre liste."}
            </Text>
            <Text style={[type.small, styles.ink]}>{adviceTrust(candidate)}</Text>
            <View style={styles.answers}>
              {isLow(candidate) && null === listed ? (
                <Button
                  label="Ajouter à la liste"
                  onPress={() =>
                    void run(candidate, `Sur la liste : ${name}`, () =>
                      api.addShoppingListItems([{ label: variant.displayName, unit: variant.usualPackageUnit ?? 'piece' }]),
                    )
                  }
                  loading={busy === variant.id}
                  disabled={waiting}
                  style={styles.flex}
                />
              ) : !isLow(candidate) && null !== listed ? (
                <Button
                  label="Retirer de ma liste"
                  onPress={() => void run(candidate, `Retiré de la liste : ${name}`, () => api.deleteShoppingListItem(listed))}
                  loading={busy === variant.id}
                  disabled={waiting}
                  style={styles.flex}
                />
              ) : null}
              <Button label="D'accord" kind="white" hint="Masque ce conseil jusqu'à la prochaine fois" onPress={() => drop(candidate)} disabled={waiting} style={isLow(candidate) === (null === listed) ? undefined : styles.flex} />
            </View>
            <TextLink
              label="Ne plus en parler"
              style={styles.center}
              onPress={() =>
                void run(candidate, `Je ne parlerai plus de : ${name}`, async () => {
                  await api.muteShoppingAdvice(variant.id);
                  setMuted((current) => [variant, ...current.filter(({ id }) => id !== variant.id)]);
                })
              }
            />
          </View>
        );
      })}
      {silent}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, color: palette.ink },
  ink: { color: palette.ink },
  center: { alignSelf: 'center' },
  card: { marginHorizontal: -space.sm, padding: 18, gap: 10, borderRadius: corner.card },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  answers: { flexDirection: 'row', gap: 10 },
});
