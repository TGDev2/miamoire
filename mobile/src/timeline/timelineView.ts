/**
 * Ce que le cuisinier voit de la frise : au plus trois blocs, gros texte, téléphone posé (SPEC §6).
 *
 * `planTimeline` calcule quand faire chaque étape ; ce module en tire ce qui se lit d'un coup d'œil :
 * « Commencez par » (avant tout début) ou « Maintenant », « En fond » (les cuissons qui tournent,
 * avec leur reste), « Ensuite », et l'heure de fin. Il dit aussi quoi faire quand on commence une
 * étape (`actionsForStart`) et coche une étape passive quand son minuteur sonne (`applyTimerDone`).
 *
 * L'heure de début réelle d'une étape vient de la session, jamais recalculée. TypeScript pur, sans
 * React Native ni Expo, sans `Date.now()` : testé directement par `node:test`.
 */

import type { CookingSession } from '../cooking/cookingSessions.ts';
import { readSteps, type ReadStep, type ReadSteps } from '../recipes/recipeSteps.ts';
import type { Timer } from '../timers/timerRules.ts';
import { timerButtonFor } from '../timers/timerTray.ts';
import { planTimeline, type Timeline, type TimelineProgress, type TimelineStep } from './schedule.ts';

/** La frise est recalculée au moins toutes les 30 secondes, en plus de chaque coche et de chaque fin de minuteur. */
export const TIMELINE_REFRESH_MS = 30_000;

/** Un texte de bloc ne dépasse jamais cette longueur : il se lit à 50 cm. */
export const BLOCK_TEXT_MAX = 90;

export const UNSTRUCTURED_NOTICE =
  "Cette recette ne dit pas quelles étapes peuvent se faire en même temps : la frise suit l'ordre écrit.";

/** Le moyen d'obtenir la structure, sans appel au modèle : le bouton de la fiche, puis l'import. */
const HOW_TO_STRUCTURE =
  "Pour que la frise le sache : Modifier avec un assistant (sur la fiche, « Modifier avec un autre assistant »), puis réimportez la recette.";

const MINUTE_MS = 60_000;

export type TimelineBlockKind = 'start' | 'now' | 'background' | 'next';

export interface TimelineBlockLine {
  /** Position de l'étape dans la recette, base 0. */
  index: number;
  /** Le texte de l'étape, coupé sur un mot à 90 caractères. */
  text: string;
  /** « encore 27 min » pour une étape en fond, sinon `null`. */
  remaining: string | null;
  /** Vrai quand l'étape a déjà commencé (heure de début notée dans la session). */
  started: boolean;
}

export interface TimelineBlock {
  kind: TimelineBlockKind;
  /** « Commencez par », « Maintenant », « En fond », « Ensuite ». */
  title: string;
  lines: TimelineBlockLine[];
}

export interface TimelineParallelStep {
  index: number;
  text: string;
}

export interface TimelineView {
  /** Au plus trois blocs, dans l'ordre d'affichage. */
  blocks: TimelineBlock[];
  /** « Fin vers 19 h 45 », en heure locale. */
  endLabel: string;
  endAt: number;
  /** Les étapes à faire qui peuvent se faire pendant une étape passive en cours. */
  parallel: TimelineParallelStep[];
  /** Recette sans structure (ou invalide) : pourquoi la frise suit l'ordre écrit, et comment l'éviter. */
  notice: string | null;
  /** La frise complète, pour qui veut le détail. */
  timeline: Timeline;
}

export interface TimelineViewInput {
  steps: ReadSteps;
  progress: TimelineProgress;
  now: number;
}

/** Le texte d'une étape en `max` caractères au plus, coupé sur un mot. */
export function fitText(text: string, max = BLOCK_TEXT_MAX): string {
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

/** « encore 27 min », « encore 1 h 05 », « c'est prêt ». */
function remainingLabel(ms: number): string {
  if (ms <= 0) return "c'est prêt";

  const minutes = Math.ceil(ms / MINUTE_MS);
  if (minutes < 60) return `encore ${minutes} min`;

  return `encore ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

const byStart = (a: TimelineStep, b: TimelineStep): number => a.start - b.start || a.index - b.index;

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

/** Les étapes qui dépendent, même de loin, d'une des étapes `blocking`. */
function dependsOn(steps: ReadStep[], index: number, blocking: Set<number>, seen = new Set<number>()): boolean {
  if (seen.has(index)) return false;
  seen.add(index);

  return steps[index].after.some((before) => blocking.has(before) || dependsOn(steps, before, blocking, seen));
}

/** Les blocs de la frise à l'heure `now`. Même entrée, même sortie ; aucun appel réseau. */
export function timelineView({ steps, progress, now }: TimelineViewInput): TimelineView {
  const timeline = planTimeline({ steps, progress, now });
  const read = steps.steps;

  const started =
    (progress?.done ?? []).some(Boolean) || Object.values(progress?.startedAt ?? {}).some((ms) => undefined !== ms);
  const isStarted = (index: number): boolean => undefined !== progress?.startedAt?.[index];

  const background = timeline.steps.filter((step) => 'running' === step.status && 'background' === step.lane).sort(byStart);
  const cooking = timeline.steps.filter((step) => 'running' === step.status && 'cook' === step.lane).sort(byStart);
  const planned = timeline.steps.filter((step) => 'planned' === step.status).sort(byStart);

  const line = (step: TimelineStep, remaining: string | null = null): TimelineBlockLine => ({
    index: step.index,
    text: fitText(step.text),
    remaining,
    started: isStarted(step.index),
  });

  const blocks: TimelineBlock[] = [];
  const shown = new Set<number>();

  const current = started ? (cooking[0] ?? planned[0]) : planned[0];
  if (undefined !== current) {
    blocks.push({ kind: started ? 'now' : 'start', title: started ? 'Maintenant' : 'Commencez par', lines: [line(current)] });
    shown.add(current.index);
  }

  if (background.length > 0) {
    blocks.push({
      kind: 'background',
      title: 'En fond',
      lines: background.map((step) => {
        shown.add(step.index);
        const endsAt = progress?.timers?.[step.index]?.endsAt ?? step.end;

        return line(step, remainingLabel(endsAt - now));
      }),
    });
  }

  const next = [...cooking, ...planned].find((step) => !shown.has(step.index));
  if (undefined !== next) {
    blocks.push({ kind: 'next', title: 'Ensuite', lines: [line(next)] });
  }

  const runningPassive = new Set(background.map((step) => step.index));
  const parallel =
    runningPassive.size > 0
      ? planned
          .filter((step) => !dependsOn(read, step.index, runningPassive))
          .map((step) => ({ index: step.index, text: fitText(step.text) }))
      : [];

  return {
    blocks,
    endLabel: `Fin vers ${clockLabel(timeline.endAt)}`,
    endAt: timeline.endAt,
    parallel,
    notice: steps.structured ? null : `${UNSTRUCTURED_NOTICE} ${HOW_TO_STRUCTURE}`,
    timeline,
  };
}

/** Ce que demande l'appui sur « Commencer ». */
export type StartAction =
  | { kind: 'recordStart'; stepIndex: number }
  | { kind: 'startTimer'; stepIndex: number; durationMs: number };

/**
 * Commencer une étape : son heure de début est notée dans la session ; une étape passive à durée
 * lance en plus son minuteur, de la durée du bouton minuteur de l'étape (`timerButtonFor`).
 */
export function actionsForStart(
  step: Pick<ReadStep, 'attention' | 'minutes' | 'range'> & { index: number },
): StartAction[] {
  const actions: StartAction[] = [{ kind: 'recordStart', stepIndex: step.index }];
  const button = 'passive' === step.attention ? timerButtonFor(step) : null;
  if (null !== button) actions.push({ kind: 'startTimer', stepIndex: step.index, durationMs: button.durationMs });

  return actions;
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
