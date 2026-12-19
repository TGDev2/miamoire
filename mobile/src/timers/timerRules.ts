/**
 * Les règles des minuteurs de cuisine, sans React Native ni horloge.
 *
 * Un minuteur est un fait enregistré : son échéance `endsAt`. Ce qui reste se
 * calcule depuis cette échéance et l'heure qu'on passe en paramètre, jamais
 * depuis un décompte tenu par un écran : un écran se démonte, une application
 * se tue, un téléphone se met en veille ; l'échéance, elle, ne bouge pas.
 */

export type TimerState = 'running' | 'paused' | 'done';

export interface Timer {
  id: string;
  sessionId: string;
  /** Position de l'étape dans la recette, à partir de 0. */
  stepIndex: number;
  /** Ce que le minuteur chronomètre, tiré du texte de l'étape. */
  label: string;
  recipeName: string;
  durationMs: number;
  state: TimerState;
  /** L'instant de la fin. Fait foi pour un minuteur en cours ; sans valeur pour un minuteur en pause. */
  endsAt: number;
  /** Le temps restant au dernier départ, à la dernière pause ou au dernier allongement. */
  remainingMs: number;
  /** L'instant où le minuteur a sonné (son échéance), pour un minuteur terminé. */
  firedAt?: number;
}

export interface TimerStart {
  sessionId: string;
  stepIndex: number;
  stepText: string;
  recipeName: string;
  durationMs: number;
}

export const LABEL_MAX_LENGTH = 40;

const STATES: readonly TimerState[] = ['running', 'paused', 'done'];

/**
 * Le début du texte de l'étape, en 40 caractères au plus, coupé sur un mot.
 *
 * Deux minuteurs qui tournent ensemble doivent se distinguer à leur nom :
 * « Faire revenir les oignons » dit ce qui cuit, « Minuteur 2 » ne dit rien.
 * Une étape sans texte retombe sur son numéro d'étape.
 */
export function timerLabel(stepText: string, stepIndex: number): string {
  const clean = stepText.replace(/\s+/g, ' ').trim();
  if (clean === '') return `Étape ${stepIndex + 1}`;

  // La première phrase, quand elle tient : elle porte en général le geste.
  const sentence = clean.match(/^[^.!?…]+/)?.[0]?.trim() ?? clean;
  if (sentence.length <= LABEL_MAX_LENGTH) return sentence.replace(/[\s,;:]+$/, '');

  // Sinon, couper au dernier espace qui laisse la place des points de suspension.
  const room = sentence.slice(0, LABEL_MAX_LENGTH);
  const lastSpace = room.lastIndexOf(' ');
  const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room.slice(0, LABEL_MAX_LENGTH - 1);

  return `${cut.replace(/[\s,;:]+$/, '')}…`;
}

export function startTimer(input: TimerStart, now: number): Timer {
  return {
    id: `${input.sessionId}-${input.stepIndex}-${now.toString(36)}`,
    sessionId: input.sessionId,
    stepIndex: input.stepIndex,
    label: timerLabel(input.stepText, input.stepIndex),
    recipeName: input.recipeName,
    durationMs: input.durationMs,
    state: 'running',
    endsAt: now + input.durationMs,
    remainingMs: input.durationMs,
  };
}

/** Le temps restant d'un minuteur en cours, jamais négatif. */
export function remainingMs(timer: Pick<Timer, 'endsAt'>, now: number): number {
  return Math.max(0, timer.endsAt - now);
}

/** Le temps restant à afficher, quel que soit l'état. */
export function displayedRemainingMs(timer: Timer, now: number): number {
  if (timer.state === 'paused') return timer.remainingMs;
  if (timer.state === 'done') return 0;
  return remainingMs(timer, now);
}

/** Un minuteur qui n'est pas dans l'état attendu revient inchangé, en copie, comme tous les résultats de ce module. */
export function pauseTimer(timer: Timer, now: number): Timer {
  if (timer.state !== 'running') return { ...timer };
  return { ...timer, state: 'paused', remainingMs: remainingMs(timer, now) };
}

export function resumeTimer(timer: Timer, now: number): Timer {
  if (timer.state !== 'paused') return { ...timer };
  return { ...timer, state: 'running', endsAt: now + timer.remainingMs };
}

/**
 * Ajoute `ms` à l'échéance. Un minuteur terminé repart pour `ms` à partir de
 * maintenant : « encore une minute » après la sonnerie, c'est une minute de plus.
 */
export function extendTimer(timer: Timer, ms: number, now: number): Timer {
  if (timer.state === 'done') {
    const { firedAt: _firedAt, ...rest } = timer;
    return { ...rest, state: 'running', endsAt: now + ms, remainingMs: ms };
  }
  return { ...timer, endsAt: timer.endsAt + ms, remainingMs: timer.remainingMs + ms, durationMs: timer.durationMs + ms };
}

/** Retire le minuteur, désigné par son identifiant ou par lui-même. */
export function stopTimer(timers: Timer[], target: string | Pick<Timer, 'id'>): Timer[] {
  const id = typeof target === 'string' ? target : target.id;
  return timers.filter((timer) => timer.id !== id);
}

/** Remplace un minuteur par sa nouvelle version, ou l'ajoute. */
export function upsertTimer(timers: Timer[], next: Timer): Timer[] {
  return timers.some((timer) => timer.id === next.id)
    ? timers.map((timer) => (timer.id === next.id ? next : timer))
    : [...timers, next];
}

/**
 * Passe à `done` tout minuteur en cours dont l'échéance est passée, avec
 * `firedAt = endsAt` : un minuteur fini pendant que l'application était fermée
 * a sonné à son échéance, pas à la réouverture. Seuls `endsAt` et `now` comptent.
 */
export function settleTimers(timers: Timer[], now: number): Timer[] {
  return timers.map((timer) =>
    timer.state === 'running' && timer.endsAt <= now
      ? { ...timer, state: 'done', remainingMs: 0, firedAt: timer.endsAt }
      : timer,
  );
}

/**
 * Les minuteurs dont la notification doit exister : en cours, échéance à venir.
 * Android efface les alarmes d'une application arrêtée de force ; le minuteur,
 * lui, est enregistré, et sa notification se reprogramme à la réouverture.
 */
export function timersToReschedule(timers: Timer[], now: number): Timer[] {
  return timers.filter((timer) => timer.state === 'running' && timer.endsAt > now);
}

const isFiniteNumber =(value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function isTimer(value: unknown): value is Timer {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;

  return (
    typeof entry.id === 'string' &&
    entry.id !== '' &&
    typeof entry.sessionId === 'string' &&
    Number.isInteger(entry.stepIndex) &&
    (entry.stepIndex as number) >= 0 &&
    typeof entry.label === 'string' &&
    typeof entry.recipeName === 'string' &&
    STATES.includes(entry.state as TimerState) &&
    isFiniteNumber(entry.durationMs) &&
    isFiniteNumber(entry.endsAt) &&
    isFiniteNumber(entry.remainingMs) &&
    (entry.firedAt === undefined || isFiniteNumber(entry.firedAt))
  );
}

/**
 * Relit le texte enregistré sous `timers.v1`.
 *
 * Le stockage n'est pas cru sur parole : une entrée incomplète, d'un état
 * inconnu ou avec un nombre non fini est écartée seule, sans emporter les
 * autres ; un texte illisible ne donne aucun minuteur.
 */
export function parseStoredTimers(raw: string | null): Timer[] {
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  return Array.isArray(parsed) ? parsed.filter(isTimer) : [];
}
