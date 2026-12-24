import { useRouter } from 'expo-router';
import React from 'react';

import { artFor } from '../design/foods';
import { FoodRow } from '../design/layout';
import { useTimers } from './TimerProvider';
import { itemSpeech, trayItems } from './timerTray';
import type { Timer } from './timerRules';
import { useNow } from './useNow';

/** The timers of the other dishes, or of all of them away from the stove: a row each, which leads back to it. */
export function TimerRows({ timers }: { timers: readonly Timer[] }) {
  const router = useRouter();
  const now = useNow(timers.some(({ state }) => 'running' === state));

  return trayItems([...timers], now).map((item) => (
    <FoodRow
      key={item.id}
      food={artFor(item.recipeName)}
      title={item.label}
      detail={item.recipeName}
      trailing={'done' === item.state ? 'Terminé' : item.remaining}
      speech={itemSpeech(item)}
      onPress={() => router.navigate(`/cooking/${encodeURIComponent(item.sessionId)}`)}
    />
  ));
}

export function AllTimers() {
  const { timers } = useTimers();

  return <TimerRows timers={timers} />;
}
