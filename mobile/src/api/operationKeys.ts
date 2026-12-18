/**
 * Quand garder une clé d'opération pour le nouvel essai d'un même geste.
 *
 * Le serveur reconnaît un geste rejoué à sa clé. Tant qu'il a peut-être écrit,
 * le nouvel essai doit repartir avec la même clé, sinon il retire un second
 * exemplaire. Pure: no value import from Expo, React or React Native.
 */

/** Gateway answers: the request may have reached the API behind them. */
const AMBIGUOUS_STATUSES = [0, 502, 503, 504];

/**
 * Vrai quand le serveur a peut-être écrit : panne de transport ou délai dépassé
 * (statut 0), passerelle en 502, 503, 504, ou réponse illisible. Faux sur toute
 * réponse tranchée, sur un abandon par l'utilisateur (-1) et sur ce qui n'est
 * pas une erreur de l'API.
 */
export function keepsOperationKey(failure: unknown): boolean {
  if (null === failure || 'object' !== typeof failure) return false;

  const { status, unreadable } = failure as { status?: unknown; unreadable?: unknown };
  if (true === unreadable) return true;

  return 'number' === typeof status && AMBIGUOUS_STATUSES.includes(status);
}

export interface OperationKeys {
  /** The key of the pending gesture on `id`, created on first use. */
  keyFor(id: string): string;
  /** The server applied the gesture: the next one is a new gesture. */
  succeeded(id: string): void;
  /** Nothing was sent: the next gesture is a new one. */
  cancelled(id: string): void;
  /** Keeps the key only when the server may have written. */
  failed(id: string, failure: unknown): void;
}

/** One operation key per id, kept across a failure where the server may have written. */
export function createOperationKeys(generate: () => string): OperationKeys {
  const keys = new Map<string, string>();

  return {
    keyFor(id) {
      const existing = keys.get(id);
      if (undefined !== existing) return existing;

      const key = generate();
      keys.set(id, key);
      return key;
    },
    succeeded(id) {
      keys.delete(id);
    },
    cancelled(id) {
      keys.delete(id);
    },
    failed(id, failure) {
      if (!keepsOperationKey(failure)) keys.delete(id);
    },
  };
}
