import type { DinnerResponse, InventoryIngredient, MealPlanEntry, Recipe } from '../api/types.ts';

/** A food of the cupboards that has a real deadline ahead. */
export interface DatedFood {
  key: string;
  label: string;
  days: number;
  useBy: string;
}

/** Up to there, a food is worth cooking tonight for its own sake. */
export const PRESSING_DAYS = 3;

/** « 2026-07-29 » read locally: `new Date('2026-07-29')` is midnight in London. */
function dayOf(iso: string): Date {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function isoDay(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function daysUntil(iso: string, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((dayOf(iso).getTime() - today.getTime()) / 86_400_000);
}

/** « aujourd'hui », « demain », « vendredi », then a date: a weekday names one day only within the week. */
export function whenText(days: number, useBy: string): string {
  if (days < 0) return 'date passée';
  if (0 === days) return "aujourd'hui";
  if (1 === days) return 'demain';

  const date = dayOf(useBy);
  if (days < 7) return date.toLocaleDateString('fr-FR', { weekday: 'long' });

  return `${1 === date.getDate() ? '1er' : date.getDate()} ${date.toLocaleDateString('fr-FR', { month: 'long' })}`;
}

/**
 * The foods by deadline, the closest first. A frozen part has a quality limit,
 * not a deadline; a date already passed is for « Faire le point », not for a
 * dish that would claim to save it.
 */
export function datedFoods(ingredients: InventoryIngredient[], now: Date): DatedFood[] {
  const foods: DatedFood[] = [];

  for (const { key, label, deadlines } of ingredients) {
    let next: DatedFood | null = null;
    for (const { frozen, useBy } of deadlines) {
      if (frozen || null === useBy) continue;
      const days = daysUntil(useBy, now);
      if (days >= 0 && (null === next || days < next.days)) next = { key, label, days, useBy };
    }
    if (null !== next) foods.push(next);
  }

  return foods.sort((a, b) => a.days - b.days || a.label.localeCompare(b.label, 'fr'));
}

export function pressing(foods: DatedFood[]): DatedFood[] {
  return foods.filter(({ days }) => days <= PRESSING_DAYS);
}

/** The pressing foods a recipe uses, and those it leaves behind. */
export function savedBy(recipe: Pick<Recipe, 'ingredientsFromInventory' | 'stockConsumptionProposal'>, foods: DatedFood[]) {
  const used = new Set([...recipe.ingredientsFromInventory, ...recipe.stockConsumptionProposal].map(({ key }) => key));
  const urgent = pressing(foods);

  return {
    saved: urgent.filter(({ key }) => used.has(key)),
    left: urgent.filter(({ key }) => !used.has(key)),
  };
}

const NUMBERS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six'];

export function savesTitle(count: number): string {
  return `Ce plat sauve ${NUMBERS[count] ?? count} ${count > 1 ? 'aliments' : 'aliment'}`;
}

/** A name in the middle of a sentence: « Crème fraîche » loses its capital, « BBQ » keeps its own. */
export function inSentence(label: string): string {
  return label.slice(1) === label.slice(1).toLowerCase() ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

/** « crème, carottes et comté »: names as typed, no article to guess. */
export function listText(names: string[]): string {
  const labels = names.map(inSentence);
  return labels.length < 2 ? (labels[0] ?? '') : `${labels.slice(0, -1).join(', ')} et ${labels[labels.length - 1]}`;
}

/** The line under the name of a dish: how long, and whether anything stands in the way. */
export function dishLine(recipe: Pick<Recipe, 'preparationTime' | 'missingIngredients' | 'plan'>, short = false): string {
  const time = `${recipe.preparationTime} ${short ? 'min' : recipe.preparationTime > 1 ? 'minutes' : 'minute'}`;
  const missing = recipe.missingIngredients.filter(({ essential }) => essential).map(({ label }) => label);
  const end = short ? '' : '.';

  if ('safety_unknown' === recipe.plan.status) return `${time}, une étiquette à vérifier${end}`;
  if (missing.length > 0) return `${time}, il manque : ${listText(missing)}${end}`;
  if ('ready' === recipe.plan.status) return `${time}, ${short ? '' : 'et '}vous avez déjà tout${end}`;

  return `${time}, ingrédients à vérifier${end}`;
}

export type Tonight =
  | { kind: 'cooked'; name: string | null }
  | { kind: 'planned'; entry: MealPlanEntry }
  | { kind: 'ideas' }
  | { kind: 'searching' }
  | { kind: 'failed'; reason: string | null }
  | { kind: 'empty' }
  | { kind: 'calm'; missed: boolean };

/**
 * What the table shows tonight. What the household decided comes first (eaten,
 * then planned), then what was prepared for it. A search that started on its own
 * and failed breaks nothing: nobody was waiting for it.
 */
export function tonight({
  dinner,
  ingredients,
  entries,
  searching,
  asked,
  now,
}: {
  dinner: DinnerResponse;
  ingredients: InventoryIngredient[];
  entries: MealPlanEntry[];
  /** This phone is waiting for the model. */
  searching: boolean;
  /** Someone is waiting for the answer of a search. */
  asked: boolean;
  now: Date;
}): Tonight {
  if ('cooked' === dinner.state) return { kind: 'cooked', name: dinner.cookedName };

  const today = isoDay(now);
  const entry = entries.find(({ date, mealSlot }) => 'dinner' === mealSlot && date.slice(0, 10) === today);
  if (undefined !== entry) return { kind: 'planned', entry };

  if (dinner.ideas.length > 0) return { kind: 'ideas' };
  if (searching || 'preparing' === dinner.state) return { kind: 'searching' };
  if (0 === ingredients.length) return { kind: 'empty' };
  if ('failed' === dinner.state && asked) return { kind: 'failed', reason: dinner.failure };

  return { kind: 'calm', missed: 'failed' === dinner.state };
}

/** From this hour on, a recipe one has just made was the dinner. */
const EVENING = 17;

export function wasDinner(fromDinner: boolean, now: Date): boolean {
  return fromDinner || now.getHours() >= EVENING;
}
