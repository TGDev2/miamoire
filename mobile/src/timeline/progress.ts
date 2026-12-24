/**
 * What a cooking session says of its progress, and what changes it: a step begun,
 * a timer that ends. The start of a step is noted once, never worked out again.
 *
 * Pure TypeScript, without `Date.now()`: tested directly by `node:test`.
 */

import type { CookingSession } from '../cooking/cookingSessions.ts';
import { readSteps } from '../recipes/recipeSteps.ts';
import type { Timer } from '../timers/timerRules.ts';
import type { TimelineProgress } from './schedule.ts';

/** The time shown moves at least this often, besides every step done and every timer. */
export const TIMELINE_REFRESH_MS = 30_000;

/** A step quoted under another one: it is read at arm's length. */
const QUOTE_MAX = 90;

/** Le texte d'une étape en `max` caractères au plus, coupé sur un mot. */
export function fitText(text: string, max = QUOTE_MAX): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;

  const room = clean.slice(0, max - 1);
  const lastSpace = room.lastIndexOf(' ');
  const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room;

  return `${cut.replace(/[\s,;:.]+$/, '')}…`;
}

/** « 19 h 45 », en heure locale. */
export function clockLabel(ms: number): string {
  const date = new Date(ms);

  return `${date.getHours()} h ${String(date.getMinutes()).padStart(2, '0')}`;
}

/** L'avancement d'une session de cuisine et de ses minuteurs, sous la forme que lit la frise. */
export function progressFor(
  session: Pick<CookingSession, 'id' | 'stepsDone' | 'stepStartedAt'>,
  count: number,
  timers: readonly Timer[] = [],
): TimelineProgress {
  const startedAt: Partial<Record<number, number>> = {};
  for (const [key, ms] of Object.entries(session.stepStartedAt ?? {})) {
    const index = Number(key);
    if (Number.isInteger(index) && typeof ms === 'number' && Number.isFinite(ms)) startedAt[index] = ms;
  }

  const running: Partial<Record<number, { endsAt: number }>> = {};
  for (const timer of timers) {
    if (timer.sessionId === session.id && timer.state === 'running') running[timer.stepIndex] = { endsAt: timer.endsAt };
  }

  return {
    done: Array.from({ length: count }, (_, index) => session.stepsDone.includes(index)),
    startedAt,
    timers: running,
  };
}

/** Note l'heure de début d'une étape ; une heure déjà notée n'est jamais remplacée. */
export function recordStart<S extends Pick<CookingSession, 'stepStartedAt'>>(session: S, index: number, now: number): S {
  if (undefined !== session.stepStartedAt[String(index)]) return session;

  return { ...session, stepStartedAt: { ...session.stepStartedAt, [String(index)]: now } };
}

/**
 * La fin d'un minuteur coche l'étape passive qu'il chronométrait. Une étape déjà cochée le reste ;
 * un minuteur d'une autre session, qui n'a pas sonné, ou d'une étape active (que le cuisinier coche
 * lui-même) ne change rien.
 */
export function applyTimerDone<S extends Pick<CookingSession, 'id' | 'stepsDone' | 'recipe'>>(
  session: S,
  timer: Pick<Timer, 'sessionId' | 'stepIndex' | 'state'>,
): S {
  if (timer.sessionId !== session.id || 'done' !== timer.state || session.stepsDone.includes(timer.stepIndex)) {
    return session;
  }
  if ('passive' !== readSteps(session.recipe).steps[timer.stepIndex]?.attention) return session;

  return { ...session, stepsDone: [...session.stepsDone, timer.stepIndex].sort((a, b) => a - b) };
}
