/**
 * La frise d'une recette : quand faire chaque étape, calculé par le code (SPEC §6, ADR-4).
 *
 * Le planning n'est jamais demandé au modèle : il se déduit des étapes lues (`readSteps`), de
 * l'avancement et de l'heure, de façon déterministe, ce qui permet de le recalculer à chaque
 * coche, à chaque fin de minuteur et quand l'heure avance.
 *
 * Règles : un seul cuisinier (deux étapes actives ne se chevauchent jamais) ; une passive peut
 * chevaucher n'importe quelle étape ; les dépendances sont respectées ; le four n'est partagé
 * qu'à la même température ; le micro-ondes et le mixeur servent à une étape à la fois.
 * But : le temps total le plus court (ordonnancement par liste, priorité au plus long chemin
 * restant, puis ordre écrit à égalité), puis la synchronisation (chaque étape qui a du jeu est
 * décalée au plus tard, sans dépasser la fin ni ses suivantes : un accompagnement finit avec le
 * plat au lieu d'attendre).
 *
 * TypeScript pur, sans React Native ni Expo, sans `Date.now()` : testé directement par `node:test`.
 */

import type { ReadStep, ReadSteps, UnstructuredReason } from '../recipes/recipeSteps.ts';

const MINUTE_MS = 60_000;
/** Une étape active sans durée connue compte 2 minutes dans l'estimation. */
const ACTIVE_WITHOUT_DURATION_MINUTES = 2;
/** Une étape active commencée et non cochée après son temps est supposée finir dans une minute. */
const OVERDUE_GRACE_MS = MINUTE_MS;

/** `cook` : le cuisinier est occupé ; `background` : cela se fait seul. */
export type TimelineLane = 'cook' | 'background';
export type TimelineStatus = 'done' | 'running' | 'planned';
export type TimelineMode = 'optimized' | 'sequential';

export interface TimelineProgress {
  /** Une valeur par étape : vrai quand l'étape est cochée. */
  done: boolean[];
  /** Heure réelle de début (ms) des étapes commencées, par indice d'étape (base 0). */
  startedAt?: Partial<Record<number, number>>;
  /** Échéance (ms) du minuteur qui court, par indice d'étape (base 0). */
  timers?: Partial<Record<number, { endsAt: number }>>;
}

export interface TimelineInput {
  steps: ReadSteps;
  progress: TimelineProgress;
  now: number;
}

export interface TimelineStep {
  /** Position de l'étape dans la recette, base 0. */
  index: number;
  text: string;
  /** Début et fin estimés, en ms. */
  start: number;
  end: number;
  lane: TimelineLane;
  status: TimelineStatus;
}

export type Timeline =
  | { mode: 'optimized'; reason: null; endAt: number; steps: TimelineStep[] }
  | { mode: 'sequential'; reason: UnstructuredReason; endAt: number; steps: TimelineStep[] };

interface Reservation {
  index: number;
  start: number;
  end: number;
}

/** Durée retenue pour une étape, en ms. */
function durationOf(step: ReadStep): number {
  const minutes = null !== step.minutes && step.minutes > 0 ? step.minutes : ACTIVE_WITHOUT_DURATION_MINUTES;

  return Math.round(minutes * MINUTE_MS);
}

function laneOf(step: ReadStep): TimelineLane {
  return 'passive' === step.attention ? 'background' : 'cook';
}

/** Vrai quand deux étapes ne peuvent pas se dérouler en même temps. */
function conflicts(a: ReadStep, b: ReadStep): boolean {
  if ('passive' !== a.attention && 'passive' !== b.attention) {
    return true;
  }
  if ('oven' === a.equipment && 'oven' === b.equipment) {
    return a.ovenTemperature !== b.ovenTemperature;
  }

  return a.equipment === b.equipment && ('microwave' === a.equipment || 'blender' === a.equipment);
}

/** Une étape cochée : elle n'occupe plus rien ; ses bornes disent ce qu'on en sait. */
function doneStep(step: ReadStep, index: number, startedAt: number | undefined, now: number): TimelineStep {
  const start = startedAt ?? now;

  return {
    index,
    text: step.text,
    start: Math.min(start, now),
    end: Math.max(Math.min(start + durationOf(step), now), Math.min(start, now)),
    lane: laneOf(step),
    status: 'done',
  };
}

/**
 * Une étape commencée et non cochée : elle finit à l'échéance de son minuteur, sinon au bout de
 * sa durée. Passé ce moment, une active est supposée finir dans une minute ; une passive a fini
 * de cuire et libère ses suivantes tout de suite.
 */
function runningStep(
  step: ReadStep,
  index: number,
  startedAt: number,
  endsAt: number | undefined,
  now: number,
): TimelineStep {
  const expected = endsAt ?? startedAt + durationOf(step);
  let end = expected;
  if (expected <= now) {
    end = 'passive' === step.attention ? now : now + OVERDUE_GRACE_MS;
  }

  return { index, text: step.text, start: startedAt, end, lane: laneOf(step), status: 'running' };
}

function endOf(steps: TimelineStep[], now: number): number {
  return steps.reduce((latest, step) => Math.max(latest, step.end), steps.length > 0 ? -Infinity : now);
}

/** Recette sans structure : l'ordre écrit, bout à bout, rien en parallèle. */
function sequential(read: ReadStep[], reason: UnstructuredReason, progress: TimelineProgress, now: number): Timeline {
  let cursor = now;
  const steps = read.map((step, index): TimelineStep => {
    const startedAt = progress.startedAt?.[index];
    if (progress.done?.[index]) {
      return doneStep(step, index, startedAt, now);
    }

    const planned =
      undefined !== startedAt
        ? runningStep(step, index, startedAt, progress.timers?.[index]?.endsAt, now)
        : { index, text: step.text, start: cursor, end: cursor + durationOf(step), lane: laneOf(step), status: 'planned' as const };
    cursor = Math.max(cursor, planned.end);

    return planned;
  });

  return { mode: 'sequential', reason, endAt: endOf(steps, now), steps };
}

/** Recette structurée : ordonnancement par liste, puis synchronisation. */
function optimized(read: ReadStep[], progress: TimelineProgress, now: number): Timeline {
  const count = read.length;
  const durations = read.map(durationOf);
  const result: Array<TimelineStep | null> = read.map(() => null);
  const reservations: Reservation[] = [];

  read.forEach((step, index) => {
    const startedAt = progress.startedAt?.[index];
    if (progress.done?.[index]) {
      result[index] = doneStep(step, index, startedAt, now);
    } else if (undefined !== startedAt) {
      const running = runningStep(step, index, startedAt, progress.timers?.[index]?.endsAt, now);
      result[index] = running;
      reservations.push({ index, start: running.start, end: running.end });
    }
  });

  const pending = new Set<number>();
  for (let index = 0; index < count; index++) {
    if (null === result[index]) {
      pending.add(index);
    }
  }
  const fixed = new Set<number>([...Array(count).keys()].filter((index) => !pending.has(index)));

  const successors: number[][] = read.map(() => []);
  read.forEach((step, index) => step.after.forEach((before) => successors[before].push(index)));

  // Plus long chemin restant : la durée de l'étape plus la plus longue chaîne de ses suivantes à faire.
  const remainingPath: number[] = [];
  const pathOf = (index: number): number => {
    if (undefined === remainingPath[index]) {
      const longest = successors[index]
        .filter((next) => pending.has(next))
        .reduce((max, next) => Math.max(max, pathOf(next)), 0);
      remainingPath[index] = durations[index] + longest;
    }

    return remainingPath[index];
  };

  const fits = (index: number, start: number, end: number, ignored = -1): boolean =>
    reservations.every(
      (other) =>
        other.index === ignored ||
        other.end <= start ||
        other.start >= end ||
        other.end === other.start ||
        !conflicts(read[index], read[other.index]),
    );

  const readyAt = (index: number): number | null => {
    let at = now;
    for (const before of read[index].after) {
      const placed = result[before];
      if (null === placed) {
        return null;
      }
      if ('done' !== placed.status) {
        at = Math.max(at, placed.end);
      }
    }

    return at;
  };

  const place = (index: number, start: number): void => {
    const end = start + durations[index];
    result[index] = { index, text: read[index].text, start, end, lane: laneOf(read[index]), status: 'planned' };
    reservations.push({ index, start, end });
    pending.delete(index);
  };

  let time = now;
  while (pending.size > 0) {
    const ready = [...pending]
      .filter((index) => {
        const at = readyAt(index);

        return null !== at && at <= time;
      })
      .sort((a, b) => pathOf(b) - pathOf(a) || a - b);

    for (const index of ready) {
      if (fits(index, time, time + durations[index])) {
        place(index, time);
      }
    }

    const upcoming = [
      ...reservations.map((reservation) => reservation.end),
      ...[...pending].map(readyAt).filter((at): at is number => null !== at),
    ].filter((at) => at > time);
    if (0 === upcoming.length) {
      break;
    }
    time = Math.min(...upcoming);
  }

  // Filet de sûreté (graphe sans cycle garanti par readSteps) : ce qui reste suit l'ordre écrit.
  for (const index of [...pending].sort((a, b) => a - b)) {
    place(index, Math.max(now, endOf(result.filter((step): step is TimelineStep => null !== step), now)));
  }

  const endAt = endOf(result as TimelineStep[], now);

  // Synchronisation : de la fin vers le début, chaque étape planifiée est décalée au plus tard
  // possible sans dépasser la fin, ni le début de ses suivantes, ni une ressource occupée.
  const order = [...Array(count).keys()]
    .filter((index) => !fixed.has(index))
    .sort((a, b) => (result[b] as TimelineStep).end - (result[a] as TimelineStep).end || b - a);

  for (const index of order) {
    const current = result[index] as TimelineStep;
    const duration = durations[index];
    const limit =
      successors[index].reduce((min, next) => Math.min(min, (result[next] as TimelineStep).start), endAt) - duration;
    if (limit <= current.start) {
      continue;
    }

    const candidates = [limit, ...reservations.map((reservation) => reservation.start - duration)]
      .filter((start) => start <= limit && start > current.start)
      .sort((a, b) => b - a);
    const start = candidates.find((candidate) => fits(index, candidate, candidate + duration, index));
    if (undefined === start) {
      continue;
    }

    result[index] = { ...current, start, end: start + duration };
    const reservation = reservations.find((item) => item.index === index) as Reservation;
    reservation.start = start;
    reservation.end = start + duration;
  }

  return { mode: 'optimized', reason: null, endAt, steps: result as TimelineStep[] };
}

/** La frise d'une recette à l'heure `now`. Même entrée, même sortie. */
export function planTimeline({ steps, progress, now }: TimelineInput): Timeline {
  const safeProgress: TimelineProgress = progress ?? { done: [] };

  if (!steps.structured) {
    return sequential(steps.steps, steps.reason, safeProgress, now);
  }

  return optimized(steps.steps, safeProgress, now);
}
