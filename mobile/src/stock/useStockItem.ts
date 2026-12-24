import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { api, ApiError, generateOperationKey } from '../api/client';
import { loadFailureText } from '../api/loadFailure';
import { createOperationKeys } from '../api/operationKeys';
import type { StockItem } from '../api/types';

export type StockItemState =
  | { state: 'loading' }
  | { state: 'gone' }
  | { state: 'failed'; message: string }
  | { state: 'ready'; item: StockItem };

/** The change makes this food identical to another one of the cupboards: the server never merges them on its own. */
export function isSameFood(exception: unknown): exception is ApiError {
  return exception instanceof ApiError && 'variant_collision' === exception.code;
}

/**
 * One food of the cupboards, read again each time its page comes back, and the
 * gestures on it. A gesture keeps its key while the server may have written, so
 * that trying again never counts twice.
 */
export function useStockItem(id: string) {
  const [current, setCurrent] = useState<StockItemState>({ state: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const keys = useRef(createOperationKeys(generateOperationKey)).current;

  const load = useCallback(async () => {
    try {
      setCurrent({ state: 'ready', item: await api.stockItem(id) });
    } catch (exception) {
      setCurrent((before) => {
        if (exception instanceof ApiError && 404 === exception.status) return { state: 'gone' };
        // Already on screen: a network that drops does not erase what one is reading.
        return 'ready' === before.state ? before : { state: 'failed', message: loadFailureText(exception) };
      });
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  /** Runs a gesture, then shows the food as it became. Gives back what stopped it, `null` when it went through. */
  const run = useCallback(
    async (gesture: string, action: (operationKey: string) => Promise<unknown>): Promise<unknown> => {
      setError(null);
      setBusy(gesture);
      try {
        await action(keys.keyFor(gesture));
        keys.succeeded(gesture);
        await load();
        return null;
      } catch (exception) {
        keys.failed(gesture, exception);
        if (isSameFood(exception)) {
          // Not an error but a question, for the screen to ask.
        } else if (exception instanceof ApiError && 409 === exception.status) {
          await load();
          setError("Quelqu'un du foyer vient de modifier cet aliment. Vérifiez, puis recommencez si besoin.");
        } else {
          // A gesture in several parts may have gone half way: show what is true now.
          await load();
          setError(loadFailureText(exception));
        }
        return exception;
      } finally {
        setBusy(null);
      }
    },
    [keys, load],
  );

  return { current, error, setError, busy, run, load, keys };
}
