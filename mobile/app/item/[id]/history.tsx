import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { api } from '../../../src/api/client';
import { loadFailureText } from '../../../src/api/loadFailure';
import type { StockItem, StockMovement } from '../../../src/api/types';
import { Button } from '../../../src/design/controls';
import { BigTitle, Screen, TopBar } from '../../../src/design/layout';
import { Breakdown, Waiting } from '../../../src/design/states';
import { face, palette, type } from '../../../src/design/tokens';
import { movementText, nameOf } from '../../../src/stock/stockText';

/** Enough for « what happened lately? ». The rest unfolds. */
const SHOWN = 12;

export default function FoodHistoryScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item, setItem] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const [detail, history] = await Promise.all([api.stockItem(id), api.movements(id)]);
      setItem(detail);
      setMovements(history.movements);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/item/${id}`));

  if (null === item) {
    if (null === failure) return <Waiting ground="yellow" />;
    return <Breakdown ground="yellow" title="Impossible de lire son histoire" message={failure} onRetry={() => void load()} onBack={back} />;
  }

  const shown = all ? movements : movements.slice(0, SHOWN);

  return (
    <Screen
      ground="yellow"
      top={<TopBar onPress={back} />}
      zone={
        <BigTitle ground="yellow" small>
          {`${nameOf(item)}, toute l'histoire`}
        </BigTitle>
      }
    >
      {shown.map((movement) => {
        const { change, title, detail, lost } = movementText(movement);

        return (
          <View key={movement.id} style={styles.row} accessible accessibilityLabel={[title, change, detail].filter(Boolean).join(', ')}>
            <Text style={[type.row, styles.change, lost && styles.lost]}>{change}</Text>
            <View style={styles.text}>
              <Text style={[type.row, styles.ink]}>{title}</Text>
              <Text style={[type.small, styles.muted]}>{detail}</Text>
            </View>
          </View>
        );
      })}
      {movements.length > shown.length ? <Button label="Voir plus ancien" kind="quiet" onPress={() => setAll(true)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 14, minHeight: 56 },
  change: { width: 96, color: palette.ink, fontFamily: face.extraBold },
  lost: { color: palette.soon },
  text: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
});
