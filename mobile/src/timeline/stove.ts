/**
 * What the cook reads on the stove: one thing at a time, on a phone lying there.
 *
 * `planTimeline` knows when each step comes; this module picks the one to show now,
 * and says when there is nothing to do but wait. Pure, no clock: `now` is given.
 */

import type { CookingSession } from '../cooking/cookingSessions.ts';
import type { ReadSteps } from '../recipes/recipeSteps.ts';
import type { Timer } from '../timers/timerRules.ts';
import { planTimeline, type Timeline, type TimelineStep } from './schedule.ts';
import { progressFor } from './progress.ts';

/** Not worth sending the cook away: what comes this soon is shown now. */
const SOON_MS = 5 * 60_000;

type Session = Pick<CookingSession, 'id' | 'stepsDone' | 'stepStartedAt' | 'createdAt'>;

export type Focus =
  /**
   * Something to do. `lead` says why this one: « Pendant ce temps ». `also` cooks
   * alone and is due: the oven to light while one peels, a gesture away.
   */
  | { kind: 'step'; index: number; lead: string; also: number | null }
  /**
   * Everything left cooks on its own: `cooking` ends first, then comes `next`.
   * `ready` waits for nothing and could be done now, only earlier than planned.
   */
  | { kind: 'wait'; cooking: number; next: { index: number; at: number } | null; ready: number | null }
  /** A timer rang and waits for an answer. `index` is what it calls for, if anything. */
  | { kind: 'rung'; timer: Timer; index: number | null }
  | { kind: 'over' };

export interface Stove {
  focus: Focus;
  timeline: Timeline;
  endAt: number;
}

/** The timers of this meal: not of another one, nor of the last time this dish was made. */
export function ownTimers(timers: readonly Timer[], session: Pick<Session, 'id' | 'createdAt'>): Timer[] {
  return timers.filter(
    (timer) =>
      timer.sessionId === session.id && ('done' !== timer.state || (timer.firedAt ?? timer.endsAt) >= session.createdAt),
  );
}

const byStart = (a: TimelineStep, b: TimelineStep) => a.start - b.start || a.index - b.index;

export function stove({ read, session, timers, now }: { read: ReadSteps; session: Session; timers: readonly Timer[]; now: number }): Stove {
  const own = ownTimers(timers, session);
  // On hold, the end moves away with the clock: that is what the pause does to the meal.
  const running = own.map((timer): Timer => ('paused' === timer.state ? { ...timer, state: 'running', endsAt: now + timer.remainingMs } : timer));
  const timeline = planTimeline({ steps: read, progress: progressFor(session, read.steps.length, running), now });
  const at = (focus: Focus): Stove => ({ focus, timeline, endAt: timeline.endAt });

  const isDone = (index: number) => session.stepsDone.includes(index);
  const rung = own.filter(({ state }) => 'done' === state).sort((a, b) => (a.firedAt ?? a.endsAt) - (b.firedAt ?? b.endsAt))[0];
  if (undefined !== rung) return at({ kind: 'rung', timer: rung, index: calledBy(read, rung.stepIndex, isDone) });

  const left = timeline.steps.filter(({ status }) => 'done' !== status).sort(byStart);
  const planned = left.filter(({ status }) => 'planned' === status);
  const step = (index: number): Stove => {
    const others = own.filter((timer) => timer.stepIndex !== index);
    const started = session.stepsDone.length > 0 || Object.keys(session.stepStartedAt).length > 0;
    const lead = !started
      ? 'Pour commencer'
      : others.some(({ state }) => 'running' === state)
        ? 'Pendant ce temps'
        : others.length > 0
          ? 'En attendant'
          : 'Maintenant';

    const also = planned.find((other) => other.index !== index && 'background' === other.lane && other.start <= now);

    return at({ kind: 'step', index, lead, also: also?.index ?? null });
  };

  const due = left.find(({ status, lane }) => 'running' === status && 'cook' === lane) ?? planned.find(({ start }) => start <= now);
  const ready = planned.find(({ index }) => read.steps[index].after.every(isDone));
  if (undefined !== due) return step(due.index);

  if (undefined !== ready && ready.start - now <= SOON_MS) return step(ready.index);

  const alone = left.filter(({ status }) => 'running' === status).sort((a, b) => a.end - b.end);
  const cooking = alone.find(({ end }) => end > now);
  if (undefined !== cooking) {
    return at({
      kind: 'wait',
      cooking: cooking.index,
      next: undefined === planned[0] ? null : { index: planned[0].index, at: planned[0].start },
      ready: ready?.index ?? null,
    });
  }

  // Cooked for long enough, without a timer to say so: the cook decides.
  const last = alone[0] ?? planned[0];
  return undefined === last ? at({ kind: 'over' }) : step(last.index);
}

/**
 * What a timer calls for: its own step when the cook was standing there, else the
 * first one that was waiting for it and for nothing more.
 */
function calledBy(read: ReadSteps, index: number, isDone: (index: number) => boolean): number | null {
  const own = read.steps[index];
  if (undefined === own) return null;
  if ('passive' !== own.attention) return isDone(index) ? null : index;

  const next = read.steps.findIndex(
    ({ after }, other) => !isDone(other) && after.includes(index) && after.every((before) => before === index || isDone(before)),
  );
  return next < 0 ? null : next;
}

/** A step made means that what it needed was made too, ticked or not. */
export function withPrerequisites(read: ReadSteps, index: number, done: readonly number[]): number[] {
  const all = new Set(done);
  const add = (position: number) => {
    if (all.has(position) && position !== index) return;
    all.add(position);
    read.steps[position]?.after.forEach((before) => !all.has(before) && add(before));
  };
  add(index);

  return [...all].sort((a, b) => a - b);
}

const NOT_A_GESTURE = /^(?:dans|pendant|sur|sous|avec|pour|en|à|au|aux|dès|après|avant|hors|une?|les?|la|l'|puis|ensuite|enfin)\b/i;

/** « Préchauffez »: the gesture of a step, short enough for the plan. */
export function gestureOf(text: string): string {
  const words = text.split(/[\s,;:.!?()]+/).filter(Boolean);
  const word = NOT_A_GESTURE.test(text) ? (words.find((entry) => /(?:ez|aites)$/i.test(entry)) ?? words[0]) : words[0];

  return undefined === word ? '' : word.charAt(0).toUpperCase() + word.slice(1);
}

export interface PlanBar {
  index: number;
  name: string;
  /** Where the step starts and ends, from 0 (the first thing done) to 1 (at the table). */
  from: number;
  to: number;
  look: 'done' | 'alone' | 'yours' | 'later';
  label: string | null;
}

/** Room for « à vous » on a phone, whatever the step lasts. */
const LABELLED = 0.3;
const DOT = 0.09;

/** The plan as bars. A short step stays visible: its bar grows, and stays inside. */
export function planBars(timeline: Timeline, now: number, current: number | null): { bars: PlanBar[]; nowAt: number } {
  const from = Math.min(now, ...timeline.steps.map(({ start }) => start));
  const span = Math.max(1, Math.max(now, timeline.endAt) - from);
  const place = (ms: number) => (ms - from) / span;

  const bars = timeline.steps.map((step): PlanBar => {
    const look =
      'done' === step.status ? 'done' : step.index === current ? 'yours' : 'running' === step.status && 'background' === step.lane ? 'alone' : 'later';
    const label =
      'done' === look
        ? 'faite'
        : 'yours' === look
          ? 'à vous'
          : 'alone' === look
            ? step.end > now
              ? `${Math.ceil((step.end - now) / 60_000)} min`
              : 'prêt'
            : null;
    const width = Math.min(1, Math.max(place(step.end) - place(step.start), null === label ? DOT : LABELLED));
    // What is done belongs to the left of now, the rest starts where it starts.
    const left = Math.min(1 - width, Math.max(0, 'done' === look ? place(step.end) - width : place(step.start)));

    return { index: step.index, name: gestureOf(step.text), from: left, to: left + width, look, label };
  });

  return { bars, nowAt: place(now) };
}
