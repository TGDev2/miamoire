import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { api } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import type { ProductVariant } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, Notice, Screen, TopBar } from '../src/design/layout';
import { FoodDot } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { palette, touch, type } from '../src/design/tokens';
import { foodName } from '../src/recipes/foodName';

/** The foods the household asked not to hear about before shopping, and how to change its mind. */
export default function ShoppingMutedScreen() {
  const router = useRouter();
  const { notify } = useFeedback();
  const [items, setItems] = useState<ProductVariant[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      setItems((await api.mutedShoppingAdvice()).items);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const back = () => (router.canGoBack() ? router.back() : router.replace('/shopping-advisor'));

  async function speakAgain(variant: ProductVariant) {
    setError(null);
    setBusy(variant.id);
    try {
      await api.unmuteShoppingAdvice(variant.id);
      setItems((current) => (current ?? []).filter(({ id }) => id !== variant.id));
      notify(`J'en reparlerai : ${foodName(variant.culinaryLabel)}`);
    } catch (exception) {
      setError(loadFailureText(exception));
    } finally {
      setBusy(null);
    }
  }

  if (null === items) {
    if (null === failure) return <Waiting ground="lilac" />;
    return <Breakdown ground="lilac" title="Impossible de lire cette liste" message={failure} onRetry={() => void load()} onBack={back} />;
  }

  return (
    <Screen
      ground="lilac"
      top={<TopBar onPress={back} />}
      zone={
        <BigTitle ground="lilac" small>
          {"Je n'en parle plus"}
        </BigTitle>
      }
    >
      {null !== error ? <Notice>{error}</Notice> : null}
      {items.map((variant) => {
        const name = foodName(variant.culinaryLabel);

        return (
          <View key={variant.id} style={styles.row}>
            <FoodDot food={artFor(name)} />
            <Text style={[type.row, styles.name]}>{name}</Text>
            <Button
              label="En reparler"
              kind="quiet"
              onPress={() => void speakAgain(variant)}
              loading={busy === variant.id}
              disabled={null !== busy}
              style={styles.again}
            />
          </View>
        );
      })}
      {0 === items.length ? <Text style={[type.body, styles.ink]}>{"Je vous parle de tout, quand c'est utile."}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { flex: 1, color: palette.ink },
  again: { minHeight: touch, borderRadius: touch / 2 },
});
