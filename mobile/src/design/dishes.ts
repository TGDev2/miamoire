import type { Recipe } from '../api/types.ts';
import type { DishArt, FoodArt } from './art.ts';
import { artFor, fold } from './foods.ts';
import type { Ground } from './tokens.ts';

/** The name of the dish decides, the first rule that matches wins. */
const RULES: ReadonlyArray<readonly [RegExp, DishArt]> = [
  [/\b(omelettes?|frittatas?|tortillas?)\b/, 'omelette'],
  [/\b(soupes?|veloutes?|potages?|bouillons?|minestrones?|gaspachos?|dahls?|currys?)\b/, 'soup'],
  [/\b(pates|tagliatelles?|spaghettis?|penne|coquillettes?|macaronis?|fusilli|nouilles?|linguine|carbonara|raviolis?)\b/, 'pasta'],
  [/\b(riz|risottos?|semoule|couscous|quinoa|boulgour|taboules?)\b/, 'rice'],
  [/\b(salades?)\b/, 'leaves'],
];

/**
 * What to put on the plate of a recipe: a drawn dish when its name says one, else
 * the first food it is made of. Nothing recognised leaves the cutlery, never a
 * drawing of something that is not in the dish.
 */
export function plateFor(recipe: Pick<Recipe, 'recipeName' | 'ingredientsFromInventory'>): { dish: DishArt; food?: FoodArt } {
  const name = fold(recipe.recipeName);
  const rule = RULES.find(([pattern]) => pattern.test(name));
  if (undefined !== rule) return { dish: rule[1] };

  const named = artFor(recipe.recipeName);
  if ('box' !== named) return { dish: 'empty', food: named };

  const food = recipe.ingredientsFromInventory.map(({ label }) => artFor(label)).find((art) => 'box' !== art && 'spice' !== art);

  return undefined === food ? { dish: 'cutlery' } : { dish: 'empty', food };
}

/** Three ideas side by side never share a ground. */
const IDEA_GROUNDS: readonly Ground[] = ['coral', 'yellow', 'green', 'lilac'];

export function groundFor(position: number): Ground {
  return IDEA_GROUNDS[Math.abs(position) % IDEA_GROUNDS.length];
}
