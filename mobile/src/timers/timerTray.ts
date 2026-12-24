/**
 * Ce que le bandeau des minuteurs affiche, sans React Native ni horloge.
 *
 * Pur : l'heure est un paramètre. Le bouton d'une étape, la liste ordonnée des
 * minuteurs avec leur reste, et l'avertissement sur les
 * autorisations se décident ici ; les composants n'ont plus qu'à les dessiner.
 */

import { parseDurations } from '../recipes/durations.ts';
import type { ReadStep } from '../recipes/recipeSteps.ts';
import { displayedRemainingMs, type Timer, type TimerState } from './timerRules.ts';

export interface TimerButton {
  /** « 10 min », « 1 h 30 » : la durée de l'étape, sur le bouton. */
  label: string;
  /** La durée du minuteur lancé : la borne basse quand l'étape donne une fourchette. */
  durationMs: number;
  /** « 3 à 4 min » quand l'étape donne une fourchette, sinon `null`. */
  rangeNote: string | null;
}

/**
 * The timer worth offering on a step. The model times every gesture, peeling
 * included: only what cooks alone is timed on its word, the rest on the text.
 */
export function stepTimer(step: ReadStep): TimerButton | null {
  if ('passive' === step.attention || 'structure' !== step.minutesSource) return timerButtonFor(step);

  const [written] = parseDurations(step.text);
  if (undefined === written) return null;

  const [min, max] = [written.minSeconds / 60, written.maxSeconds / 60];
  return timerButtonFor({ minutes: min, range: min === max ? null : { min, max } });
}

export interface TrayItem {
  id: string;
  sessionId: string;
  stepIndex: number;
  state: TimerState;
  /** Ce que le minuteur chronomètre. */
  label: string;
  recipeName: string;
  /** Le reste, « m:ss » (« h:mm:ss » au-delà d'une heure). */
  remaining: string;
}

export interface PermissionStatus {
  notifications: 'granted' | 'denied' | 'undetermined';
  exactAlarm: boolean;
}

/** Le temps restant : « 2:05 », « 59:59 », « 1:02:05 ». */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number) => String(value).padStart(2, '0');

  return total > 3600 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

/** La durée d'un bouton : « 30 s », « 10 min », « 1 min 30 », « 2 h », « 1 h 30 ». */
export function formatDuration(minutes: number): string {
  const totalSeconds = Math.round(minutes * 60);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return mins > 0 ? `${hours} h ${String(mins).padStart(2, '0')}` : `${hours} h`;
  if (mins === 0) return `${seconds} s`;
  return seconds > 0 ? `${mins} min ${seconds}` : `${mins} min`;
}

const formatNumber = (value: number): string => String(Math.round(value * 100) / 100).replace('.', ',');

/** Le bouton minuteur d'une étape, ou `null` quand l'étape n'a pas de durée. */
export function timerButtonFor(step: Pick<ReadStep, 'minutes' | 'range'>): TimerButton | null {
  const { minutes, range } = step;
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return null;

  return {
    label: formatDuration(minutes),
    durationMs: Math.round(minutes * 60_000),
    rangeNote: range ? `${formatNumber(range.min)} à ${formatNumber(range.max)} min` : null,
  };
}

const RANK: Record<TimerState, number> = { done: 0, running: 1, paused: 2 };

/** La clé de tri dans un état : le plus ancien fini, l'échéance la plus proche, le reste le plus court. */
function orderKey(timer: Timer): number {
  if (timer.state === 'done') return timer.firedAt ?? timer.endsAt;
  if (timer.state === 'running') return timer.endsAt;
  return timer.remainingMs;
}

/**
 * Tous les minuteurs, de toutes les recettes : ceux qui ont sonné d'abord (le
 * plus ancien en tête), puis ceux qui tournent (le plus proche de sonner), puis
 * ceux en pause (le plus court). À égalité, par libellé.
 */
export function trayItems(timers: Timer[], now: number): TrayItem[] {
  return [...timers]
    .sort(
      (a, b) =>
        RANK[a.state] - RANK[b.state] || orderKey(a) - orderKey(b) || a.label.localeCompare(b.label, 'fr'),
    )
    .map((timer) => ({
      id: timer.id,
      sessionId: timer.sessionId,
      stepIndex: timer.stepIndex,
      state: timer.state,
      label: timer.label,
      recipeName: timer.recipeName,
      remaining: formatRemaining(displayedRemainingMs(timer, now)),
    }));
}

/** Ce que la phrase du bandeau dit d'un minuteur, pour un lecteur d'écran. */
export function itemSpeech(item: TrayItem): string {
  const where = `${item.label}, ${item.recipeName}`;
  if (item.state === 'done') return `${where} : terminé`;
  if (item.state === 'paused') return `${where} : en pause, ${item.remaining} restantes`;
  return `${where} : ${item.remaining} restantes`;
}

/**
 * Le message à montrer quand les autorisations ne permettent pas de sonner
 * partout, ou `null` quand tout va bien. Les minuteurs restent utilisables à l'écran.
 */
export function permissionNotice(status: PermissionStatus): string | null {
  if (status.notifications === 'denied') {
    return 'Notifications refusées : les minuteurs ne sonneront pas application fermée. Ils restent visibles ici.';
  }
  if (status.notifications === 'granted' && !status.exactAlarm) {
    return 'Les minuteurs risquent de sonner en retard. Autorisez les alarmes et rappels dans les Réglages d’Android.';
  }
  return null;
}
