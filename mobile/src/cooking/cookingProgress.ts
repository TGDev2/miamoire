/**
 * Ce qui se décide sans écran dans une session de cuisine : d'où elle vient, et
 * quelles étapes sont cochées. Pur, sans AsyncStorage : testé directement par `node:test`.
 */

import type { CookingSession, CookingSource } from './cookingSessions.ts';

/**
 * La source d'une session selon la fiche d'où l'on cuisine : `saved/[id]` donne
 * `savedRecipeId`, `meal-plan-entry/[id]` donne `mealPlanEntryId`, une proposition
 * (`recipe/[index]`) n'en donne aucune. Une même recette venue de deux endroits
 * est donc deux sessions : leurs étapes cochées ne se mélangent pas.
 */
export function cookingSourceFor(origin: {
  savedId?: string | null;
  mealPlanEntryId?: string | null;
}): CookingSource {
  if (origin.mealPlanEntryId) return { mealPlanEntryId: origin.mealPlanEntryId };
  if (origin.savedId) return { savedRecipeId: origin.savedId };
  return {};
}

/** Coche l'étape `index` (à partir de 0), ou la décoche si elle l'est ; la session reçue n'est pas modifiée. */
export function toggleStep(session: CookingSession, index: number): CookingSession {
  const stepsDone = session.stepsDone.includes(index)
    ? session.stepsDone.filter((done) => done !== index)
    : [...session.stepsDone, index].sort((a, b) => a - b);

  return { ...session, stepsDone };
}

const HOUR_MS = 3_600_000;

/** Longer than any meal: the same dish another day starts with nothing ticked. */
const SESSION_HOURS = 18;

/** Everything made and nobody came to the table: the meal is over, the next one is another. */
const FINISHED_HOURS = 3;

export function isPast(
  session: Pick<CookingSession, 'createdAt' | 'stepsDone' | 'stepStartedAt' | 'eatenAt'> & { recipe: Pick<CookingSession['recipe'], 'steps'> },
  now: number,
): boolean {
  const finished = undefined === session.eatenAt && session.stepsDone.length >= session.recipe.steps.length;
  const last = Math.max(session.createdAt, ...Object.values(session.stepStartedAt));

  return finished ? now - last > FINISHED_HOURS * HOUR_MS : now - session.createdAt > SESSION_HOURS * HOUR_MS;
}
