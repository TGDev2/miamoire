/**
 * Lire les étapes d'une recette, v1 ou v2, sans jamais planter.
 *
 * Une recette v1 (enregistrée avant le format v2, jamais réécrite) n'a que des textes. Une
 * recette v2 sert en plus `stepDetails`, alignée par position sur `steps`. Le stockage n'est
 * pas cru aveuglément : la structure doit passer les contrôles de la SPEC §4.3, sinon elle est
 * abandonnée et la recette se lit dans l'ordre écrit, avec les durées lues dans le texte.
 *
 * TypeScript pur, sans React Native ni Expo : testé directement par `node:test`.
 */

import type { Recipe, RecipeSpice, StepAttention, StepDetail, StepEquipment } from '../api/types.ts';
import { parseDurations } from './durations.ts';

/** D'où vient la durée d'une étape : de la structure servie, ou lue dans son texte. */
export type MinutesSource = 'structure' | 'text';

/** Pourquoi la structure n'est pas utilisée : absente (v1), ou présente mais invalide. */
export type UnstructuredReason = 'none' | 'invalid';

export interface ReadStep {
  text: string;
  /** Borne basse, en minutes décimales (1,5 pour « 1 min 30 »). `null` sans durée connue. */
  minutes: number | null;
  minutesSource: MinutesSource | null;
  /** La fourchette lue dans le texte (« 3 à 4 minutes »), en minutes. */
  range: { min: number; max: number } | null;
  /** Les champs suivants viennent de la structure : vides quand elle est absente ou invalide. */
  attention: StepAttention | null;
  /** Indices base 0 des étapes qui doivent être finies avant celle-ci. */
  after: number[];
  equipment: StepEquipment | null;
  ovenTemperature: number | null;
}

export type ReadSteps =
  | { structured: true; reason: null; steps: ReadStep[] }
  | { structured: false; reason: UnstructuredReason; steps: ReadStep[] };

const MAX_MINUTES = 1440;
const MIN_OVEN_TEMPERATURE = 30;
const MAX_OVEN_TEMPERATURE = 300;
const ATTENTIONS: readonly string[] = ['active', 'passive'];
const EQUIPMENTS: readonly string[] = ['none', 'oven', 'microwave', 'blender'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Les textes lisibles : une chaîne, ou un objet portant `text` (forme brute) ; le reste est ignoré. */
function textsOf(steps: unknown): string[] {
  if (!Array.isArray(steps)) {
    return [];
  }

  const texts: string[] = [];
  for (const step of steps) {
    if (typeof step === 'string') {
      texts.push(step);
    } else if (isRecord(step) && typeof step.text === 'string') {
      texts.push(step.text);
    }
  }

  return texts;
}

function isValidDetail(detail: unknown, position: number, count: number): detail is StepDetail {
  if (!isRecord(detail)) {
    return false;
  }

  const { minutes, attention, after, equipment, ovenTemperature } = detail;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0 || minutes > MAX_MINUTES) {
    return false;
  }
  if (typeof attention !== 'string' || !ATTENTIONS.includes(attention)) {
    return false;
  }
  if ('passive' === attention && minutes <= 0) {
    return false;
  }
  if (typeof equipment !== 'string' || !EQUIPMENTS.includes(equipment)) {
    return false;
  }
  if (
    typeof ovenTemperature !== 'number' ||
    !(0 === ovenTemperature || (ovenTemperature >= MIN_OVEN_TEMPERATURE && ovenTemperature <= MAX_OVEN_TEMPERATURE))
  ) {
    return false;
  }

  // Chaque dépendance désigne une autre étape qui existe (numéros base 1).
  return (
    Array.isArray(after) &&
    after.every(
      (target) => Number.isInteger(target) && target >= 1 && target <= count && target !== position + 1,
    )
  );
}

/** Vrai quand le graphe `after` est sans cycle (parcours en profondeur, trois couleurs). */
function isAcyclic(details: StepDetail[]): boolean {
  const state: Array<0 | 1 | 2> = details.map(() => 0);

  const visit = (position: number): boolean => {
    if (1 === state[position]) {
      return false;
    }
    if (2 === state[position]) {
      return true;
    }

    state[position] = 1;
    for (const target of details[position].after) {
      if (!visit(target - 1)) {
        return false;
      }
    }
    state[position] = 2;

    return true;
  };

  return details.every((_, position) => visit(position));
}

/** `null` quand la structure est valide, sinon pourquoi elle ne sert pas. */
function structureProblem(stepDetails: unknown, count: number): UnstructuredReason | null {
  if (undefined === stepDetails || null === stepDetails) {
    return 'none';
  }
  if (!Array.isArray(stepDetails)) {
    return 'invalid';
  }
  if (0 === stepDetails.length) {
    return 'none';
  }
  if (stepDetails.length !== count) {
    return 'invalid';
  }
  if (!stepDetails.every((detail, position) => isValidDetail(detail, position, count))) {
    return 'invalid';
  }

  return isAcyclic(stepDetails as StepDetail[]) ? null : 'invalid';
}

/** La durée lue dans le texte : la première écrite. */
function fromText(text: string): Pick<ReadStep, 'minutes' | 'minutesSource' | 'range'> {
  const [first] = parseDurations(text);
  if (undefined === first) {
    return { minutes: null, minutesSource: null, range: null };
  }

  return {
    minutes: first.minSeconds / 60,
    minutesSource: 'text',
    range:
      first.maxSeconds === first.minSeconds
        ? null
        : { min: first.minSeconds / 60, max: first.maxSeconds / 60 },
  };
}

/** Les étapes d'une recette. Ne lève jamais d'exception, quelle que soit la forme stockée. */
export function readSteps(recipe: Pick<Recipe, 'steps' | 'stepDetails'>): ReadSteps {
  const texts = textsOf(recipe?.steps);
  const problem = structureProblem(recipe?.stepDetails, texts.length);

  if (null !== problem) {
    return {
      structured: false,
      reason: problem,
      steps: texts.map((text) => ({
        text,
        ...fromText(text),
        attention: null,
        after: [],
        equipment: null,
        ovenTemperature: null,
      })),
    };
  }

  const details = recipe.stepDetails as StepDetail[];

  return {
    structured: true,
    reason: null,
    steps: texts.map((text, position) => {
      const detail = details[position];

      return {
        text,
        ...(detail.minutes > 0
          ? { minutes: detail.minutes, minutesSource: 'structure' as const, range: null }
          : fromText(text)),
        attention: detail.attention,
        after: detail.after.map((target) => target - 1),
        equipment: detail.equipment,
        ovenTemperature: detail.ovenTemperature,
      };
    }),
  };
}

/** Les épices qui entrent à l'étape `index` (base 0) ; `[]` pour une recette v1. */
export function spicesForStep(recipe: Pick<Recipe, 'spices'>, index: number): RecipeSpice[] {
  const spices: unknown = recipe?.spices;
  if (!Array.isArray(spices)) {
    return [];
  }

  return spices.filter((spice): spice is RecipeSpice => isRecord(spice) && spice.step === index + 1);
}

/** The text of a step as it is shown: « 3 » and « cm » stay on the same line. */
export function stepText(text: string): string {
  return text.replace(/(\d) (?=(?:°C|cm|mm|g|kg|ml|cl|l|min|minutes?|h|heures?|secondes?)(?![a-zà-ÿ]))/gi, '$1\u00a0');
}
