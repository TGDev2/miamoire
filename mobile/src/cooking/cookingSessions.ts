/**
 * Les sessions de cuisine, enregistrées sous la clé `cooking.v1`.
 *
 * Une session garde un instantané de la recette : une notification de minuteur
 * doit pouvoir rouvrir l'étape application tuée, y compris pour une proposition
 * qui n'a jamais été enregistrée sur le serveur et n'existe plus nulle part ailleurs.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Recipe } from '../api/types';
import type { Ground } from '../design/tokens';
import { isPast } from './cookingProgress.ts';

const KEY = 'cooking.v1';

/** Au-delà, les plus anciennes sessions sont oubliées : chacune porte une recette entière. */
const MAX_SESSIONS = 20;

export interface CookingSource {
  savedRecipeId?: string;
  mealPlanEntryId?: string;
}

export interface CookingSession {
  id: string;
  recipe: Recipe;
  source: CookingSource;
  /** Positions (à partir de 0) des étapes cochées. */
  stepsDone: number[];
  /** Heure réelle de début des étapes commencées, par position. */
  stepStartedAt: Record<string, number>;
  createdAt: number;
  /** What the end of the meal needs. Missing from a session of an older version. */
  meal?: CookingMeal;
  /** When the foods left the cupboards: once, whoever asks again. */
  eatenAt?: number;
}

export interface CookingMeal {
  /** Makes the end of the meal repeatable: the same key takes the foods out once. */
  operationKey: string;
  /** Opened from « À table »: it settles the evening for the household. */
  dinner: boolean;
  ground: Ground;
  /** Nothing leaves the cupboards on a recipe whose foods or allergens are in doubt. */
  blocked: boolean;
}

/** FNV-1a 32 bits : un identifiant court et stable, sans dépendance. */
function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

/**
 * La même recette, venue du même endroit, rouvre la même session : revenir sur
 * la fiche pendant la cuisson retrouve les étapes cochées et les minuteurs.
 */
export function sessionIdFor(recipe: Pick<Recipe, 'recipeName' | 'steps'>, source: CookingSource): string {
  const key = JSON.stringify([
    recipe.recipeName,
    recipe.steps,
    source.savedRecipeId ?? null,
    source.mealPlanEntryId ?? null,
  ]);
  return `cook-${hash(key)}`;
}

export function newSession(recipe: Recipe, source: CookingSource, now: number): CookingSession {
  return { id: sessionIdFor(recipe, source), recipe, source, stepsDone: [], stepStartedAt: {}, createdAt: now };
}

function isSession(value: unknown): value is CookingSession {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  const recipe = entry.recipe as Record<string, unknown> | null;

  return (
    typeof entry.id === 'string' &&
    recipe !== null &&
    typeof recipe === 'object' &&
    typeof recipe.recipeName === 'string' &&
    Array.isArray(recipe.steps) &&
    Array.isArray(entry.stepsDone) &&
    entry.stepStartedAt !== null &&
    typeof entry.stepStartedAt === 'object' &&
    typeof entry.createdAt === 'number'
  );
}

/** Le texte enregistré, relu sans confiance aveugle : une session abîmée est écartée seule. */
export function parseStoredSessions(raw: string | null): Record<string, CookingSession> {
  if (raw === null) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, CookingSession] => isSession(entry[1]) && entry[1].id === entry[0],
    ),
  );
}

async function readAll(): Promise<Record<string, CookingSession>> {
  return parseStoredSessions(await AsyncStorage.getItem(KEY));
}

export async function readSession(id: string): Promise<CookingSession | null> {
  return (await readAll())[id] ?? null;
}

/** Enregistre (ou remplace) la session. Une lecture qui échoue lève, et rien n'est écrit. */
export async function saveSession(session: CookingSession): Promise<void> {
  const all = { ...(await readAll()), [session.id]: session };
  const kept = Object.values(all)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_SESSIONS);

  await AsyncStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept.map((entry) => [entry.id, entry]))));
}

/** Rouvre la session de cette recette si elle est du jour, sinon en crée une. */
export async function openSession(recipe: Recipe, source: CookingSource, now: number, meal: CookingMeal): Promise<CookingSession> {
  const existing = await readSession(sessionIdFor(recipe, source));
  // The first key stays: a meal whose answer got lost must not be taken out twice.
  const session =
    existing && !isPast(existing, now)
      ? { ...existing, meal: { ...meal, operationKey: existing.meal?.operationKey ?? meal.operationKey } }
      : { ...newSession(recipe, source, now), meal };
  await saveSession(session);

  return session;
}
