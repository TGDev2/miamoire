import type { Recipe } from '../api/types.ts';
import type { DishArt, FoodArt } from './art.ts';
import { FOODS, artFor, firstNamed, fold } from './foods.ts';
import type { Ground } from './tokens.ts';

type OnPlate = { dish: DishArt; food?: FoodArt };

const DISHES: ReadonlyArray<readonly [RegExp, OnPlate]> = [
  [/\b(omelettes?|frittatas?|tortillas?)\b/, { dish: 'omelette' }],
  [/\b(soupes?|veloutes?|potages?|bouillons?|minestrones?|gaspachos?|dahls?|currys?)\b/, { dish: 'soup' }],
  [/\b(tartes?|tartelettes?|tourtes?|quiches?|pizzas?|flammekueches?|flamiches?|pissaladieres?)\b/, { dish: 'tart' }],
  [/\b(gratins?|gratinee?s?|lasagnes?|parmentiers?|tartiflettes?|croziflettes?|moussakas?|crumbles?)\b/, { dish: 'gratin' }],
  [/\b(ragouts?|cocottes?|mijotee?s?|tajines?|tagines?|blanquettes?|bourguignons?|potees?|cassoulets?|chilis?|pot-au-feu|daubes?|goulaschs?|lentilles?)\b/, { dish: 'stew' }],
  [/\b(pates|tagliatelles?|spaghettis?|penne|coquillettes?|macaronis?|fusilli|nouilles?|linguine|carbonara|raviolis?)\b/, { dish: 'pasta' }],
  [/\b(riz|risottos?|semoule|couscous|quinoa|boulgour|taboules?)\b/, { dish: 'rice' }],
  [/\b(salades?)\b/, { dish: 'leaves' }],
];

/** Kept in a jar or a carton: they go into a dish, they are never the dish. */
const NEVER_ALONE: ReadonlySet<FoodArt> = new Set(['box', 'spice', 'can', 'bottle', 'milk', 'cream', 'butter', 'leftovers', 'onion']);

/** The dishes first: at the same word, « salade » is a plate of leaves, not a bag of them. */
const NAMED: ReadonlyArray<readonly [RegExp, OnPlate]> = [
  ...DISHES,
  ...FOODS.filter(([, food]) => !NEVER_ALONE.has(food)).map(([pattern, food]) => [pattern, { dish: 'empty', food }] as const),
];

/**
 * What to put on the plate of a recipe: the dish or the food its name says first
 * (« Filet mignon et riz » is a meat, « Tourte aux pommes de terre » a pie), else
 * the first food it is made of. Nothing recognised leaves the cutlery, never a
 * drawing of something that is not in the dish.
 */
export function plateFor(recipe: Pick<Recipe, 'recipeName' | 'ingredientsFromInventory'>): OnPlate {
  const named = firstNamed(NAMED, fold(recipe.recipeName));
  if (null !== named) return named.art;

  const food = recipe.ingredientsFromInventory.map(({ label }) => artFor(label)).find((art) => !NEVER_ALONE.has(art));

  return undefined === food ? { dish: 'cutlery' } : { dish: 'empty', food };
}

/** Three ideas side by side never share a ground. */
const IDEA_GROUNDS: readonly Ground[] = ['coral', 'yellow', 'green', 'lilac'];

export function groundFor(position: number): Ground {
  return IDEA_GROUNDS[Math.abs(position) % IDEA_GROUNDS.length];
}
