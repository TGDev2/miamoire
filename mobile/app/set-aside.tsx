import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { api, generateOperationKey } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import { createOperationKeys } from '../src/api/operationKeys';
import type { StockItem } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, Lead, ListScreen, Notice, Screen, TopBar } from '../src/design/layout';
import { FoodDot, HeroPlate } from '../src/design/Plate';
import { Breakdown, Waiting } from '../src/design/states';
import { palette, touch, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { nameOf, rowDetail } from '../src/stock/stockText';

/** What left the cupboards without being thrown away, and how to bring it back. */
export default function SetAsideScreen() {
  const router = useRouter();
  const { notify } = useFeedback();
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const stock = await api.stockItems({ archived: true });
      setItems([...stock.items].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'fr')));
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function restore(item: StockItem) {
    haptics.tap();
    setError(null);
    setBusy(item.id);
    try {
      await api.restoreStockItem(item.id, keys.keyFor(item.id));
      keys.succeeded(item.id);
      setItems((current) => (current ?? []).filter(({ id }) => id !== item.id));
      notify(`De retour dans vos placards : ${nameOf(item)}`);
    } catch (exception) {
      keys.failed(item.id, exception);
      setError(loadFailureText(exception));
    } finally {
      setBusy(null);
    }
  }

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  if (null === items) {
    if (null === failure) return <Waiting ground="blue" />;
    return <Breakdown ground="blue" title="Impossible de lire ce qui est mis de côté" message={failure} onRetry={() => void load()} onBack={back} />;
  }

  if (0 === items.length) {
    return (
      <Screen
        ground="blue"
        hero={<HeroPlate ground="blue" />}
        top={<TopBar onPress={back} />}
        zone={
          <>
            <BigTitle ground="blue">{"Rien n'est mis de côté"}</BigTitle>
            <Lead ground="blue">Un aliment mis de côté quitte vos placards sans être jeté. Il vous attend ici.</Lead>
          </>
        }
      >
        <Button label="Revenir aux placards" onPress={back} />
      </Screen>
    );
  }

  return (
    <ListScreen<StockItem, { title: string }>
      ground="blue"
      top={<TopBar onPress={back} />}
      zone={
        <>
          <BigTitle ground="blue" small>
            Mis de côté
          </BigTitle>
          <Lead ground="blue">Ces aliments ne comptent plus dans vos placards. Vous pouvez les remettre quand vous voulez.</Lead>
        </>
      }
      sections={[{ title: '', data: items }]}
      keyOf={({ id }) => id}
      renderItem={(item) => (
        <View style={styles.row}>
          <Pressable
            onPress={() => router.push(`/item/${item.id}`)}
            accessibilityRole="button"
            accessibilityLabel={`${nameOf(item)}, ${rowDetail(item)}`}
            style={styles.main}
          >
            <FoodDot food={artFor(nameOf(item), Boolean(item.spice))} />
            <View style={styles.flex}>
              <Text style={[type.row, styles.ink]}>{nameOf(item)}</Text>
              <Text style={[type.small, styles.muted]}>{rowDetail(item)}</Text>
            </View>
          </Pressable>
          <Button
            label="Remettre"
            kind="quiet"
            onPress={() => void restore(item)}
            loading={busy === item.id}
            disabled={null !== busy}
            style={styles.restore}
          />
        </View>
      )}
      footer={null !== error ? <Notice>{error}</Notice> : null}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  main: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  restore: { minHeight: touch, borderRadius: touch / 2 },
});
