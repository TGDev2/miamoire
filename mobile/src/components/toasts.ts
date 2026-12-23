/**
 * What the feedback pill shows, for how long, and what it holds back. No React
 * here: the order of these gestures is where an action gets lost, so it is tested.
 */

/** Le délai de grâce. Assez long pour se raviser, assez court pour ne pas douter. */
export const UNDO_MS = 5000;

/** Une pastille sans annulation ne fait qu'informer : elle n'a pas à s'attarder. */
export const NOTICE_MS = 3200;

/** Long enough to be read, then acted on: a gesture to redo. */
export const FAILURE_MS = 8000;

/** Nobody was waiting for it: time to look up, read, then decide to go. */
export const OFFER_MS = 12000;

export interface UndoableAction {
  /** Ce qui vient de se passer, au passé et nommé : « Yaourt nature — jeté ». */
  message: string;
  /** La requête, retenue cinq secondes. */
  commit: () => Promise<unknown>;
  /** Remettre la ligne quand la personne se ravise. */
  onUndo?: () => void;
  /** Remettre la ligne quand le serveur refuse — après coup, donc à dire. */
  onFailed?: (message: string) => void;
}

/** Something that happened on its own, and where to see it. */
export interface Announcement {
  message: string;
  label: string;
  onPress: () => void;
}

export interface Toast {
  id: number;
  message: string;
  kind: 'notice' | 'undo' | 'failure' | 'offer';
  announcement?: Announcement;
}

export const DURATIONS: Record<Toast['kind'], number> = {
  notice: NOTICE_MS,
  undo: UNDO_MS,
  failure: FAILURE_MS,
  offer: OFFER_MS,
};

function errorMessage(exception: unknown): string {
  return exception instanceof Error ? exception.message : 'Enregistrement impossible.';
}

export function createToasts(onChange: (toast: Toast | null) => void, onFailure: () => void = () => undefined) {
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** L'action retenue. Tant qu'elle est là, rien n'est parti au serveur. */
  let pending: UndoableAction | null = null;
  /** What waits for the end of the toast on screen. */
  let waiting: Omit<Toast, 'id'>[] = [];

  function clear() {
    if (null !== timer) clearTimeout(timer);
    timer = null;
  }

  function show(toast: Omit<Toast, 'id'>) {
    clear();
    onChange({ id: nextId++, ...toast });
    timer = setTimeout(() => {
      flush();
      next();
    }, DURATIONS[toast.kind]);
  }

  /** Ends the toast on screen, and shows what waited behind it. */
  function next() {
    clear();
    const toast = waiting.shift();
    if (undefined === toast) onChange(null);
    else show(toast);
  }

  /** Envoie ce qui est retenu, tout de suite. Sans attendre la fin de la requête. */
  function flush() {
    const action = pending;
    pending = null;
    if (null === action) return;

    void action.commit().catch((exception) => {
      const message = errorMessage(exception);
      onFailure();
      action.onFailed?.(message);

      const failure = { message, kind: 'failure' } as const;
      // Another gesture may be held by now: taking its toast would take its
      // « Annuler » away, and its timer, without which it would never be sent.
      if (null === pending) show(failure);
      else waiting.unshift(failure);
    });
  }

  return {
    // Une nouvelle pastille chasse la précédente : celle qui retenait une
    // action doit alors la libérer, sinon le geste serait perdu sans un mot.
    notify(message: string) {
      flush();
      show({ message, kind: 'notice' });
    },

    notifyFailure(message: string) {
      flush();
      show({ message, kind: 'failure' });
    },

    announce(announcement: Announcement) {
      const toast = { message: announcement.message, kind: 'offer', announcement } as const;
      if (null === timer) show(toast);
      else waiting.push(toast);
    },

    commitWithUndo(action: UndoableAction) {
      flush();
      pending = action;
      show({ message: action.message, kind: 'undo' });
    },

    undo() {
      const action = pending;
      pending = null;
      action?.onUndo?.();
      next();
    },

    follow(announcement: Announcement) {
      next();
      announcement.onPress();
    },

    /**
     * Quitter l'application ne doit pas suspendre un geste engagé : on l'envoie,
     * and « Annuler » goes with it, since it would no longer cancel anything.
     */
    leave() {
      if (null === pending) return;
      flush();
      clear();
      onChange(null);
    },

    /** Back in the application: what waited can now be read. */
    resume() {
      if (null === timer && waiting.length > 0) next();
    },

    dispose() {
      flush();
      clear();
      waiting = [];
    },
  };
}
