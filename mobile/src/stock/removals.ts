import { useSyncExternalStore } from 'react';

/**
 * The foods whose removal is on its way: said, but held back while one may change
 * one's mind. The food page starts it, the cupboards must already show it gone.
 */
let leaving: ReadonlySet<string> = new Set();
/** Counts what reached the server, for a list on screen to read it again. */
let settled = 0;
let snapshot = { leaving, settled };
const listeners = new Set<() => void>();

function publish() {
  snapshot = { leaving, settled };
  listeners.forEach((listener) => listener());
}

export const removals = {
  start(id: string) {
    leaving = new Set([...leaving, id]);
    publish();
  },
  /** Taken back, or refused: the food is still there. */
  cancel(id: string) {
    leaving = new Set([...leaving].filter((entry) => entry !== id));
    publish();
  },
  /** Done on the server: the list is stale until it is read again. */
  done(id: string) {
    leaving = new Set([...leaving].filter((entry) => entry !== id));
    settled += 1;
    publish();
  },
};

export function useRemovals() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}
