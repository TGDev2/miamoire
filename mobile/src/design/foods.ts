import type { FoodArt } from './art.ts';

const DIACRITICS = new RegExp('[\\u0300-\\u036f]', 'g');

export function fold(value: string): string {
  return value.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(DIACRITICS, '');
}

/**
 * The first rule that matches wins, so the precise name comes before the word it
 * contains: « pomme de terre » before anything about apples, « beurre de
 * cacahuète » before butter. A wrong drawing is worse than the plain box.
 */
const RULES: ReadonlyArray<readonly [RegExp, FoodArt]> = [
  [/\b(beurres? de cacahuetes?|laits? (de coco|d'amandes?|de soja|d'avoine)|pains? d'epices?)\b/, 'box'],
  // « Sauce tomate », « sauce pour nouilles »: a jar, not what it goes with.
  [/^sauces?\b/, 'can'],
  [/\b(gratins?|restes?|lasagnes?|quiches?|plats? prepares?)\b/, 'leftovers'],
  [/\b(conserves?|boites? de|pois chiches?|lentilles?|haricots? rouges?|concentre)\b/, 'can'],
  [/\b(petits? pois)\b/, 'peas'],
  [/\b(pommes? de terre|patates?)\b/, 'potato'],
  [/\b(epinards?|salades?|laitues?|roquettes?|mache|basilic|choux? kale|blettes?)\b/, 'spinach'],
  [/\b(yaourts?|yogourts?|petits? suisses?|skyrs?|fromages? blancs?)\b/, 'yogurt'],
  // « Crème » alone or as a dairy: neither « crème dessert » nor « crème de marrons ».
  [/^cremes?$|\bcremes? (fraiches?|liquides?|epaisses?|entieres?)\b|\b(mascarpone|ricotta)\b/, 'cream'],
  [/\b(comtes?|fromages?|emmental|gruyere|parmesan|mozzarella|cheddar|camembert|brie|feta|chevre)\b/, 'cheese'],
  [/\b(saumons?|truites?|thon|cabillauds?|colins?|poissons?)\b/, 'salmon'],
  [/\b(poulets?|dindes?|boeufs?|porcs?|veau|agneau|escalopes?|steaks?|jambons?|lardons?|saucisses?|viandes?)\b/, 'meat'],
  [/\bcarottes?\b/, 'carrot'],
  [/\btomates?\b/, 'tomato'],
  [/\b(pates|tagliatelles?|spaghettis?|penne|coquillettes?|macaronis?|fusilli|nouilles?|linguine)\b/, 'pasta'],
  [/\boeufs?\b/, 'eggs'],
  [/\b(riz|semoule|quinoa|boulgour)\b/, 'rice'],
  [/\blaits?\b/, 'milk'],
  [/\bbeurres?\b/, 'butter'],
  [/\b(pains?|baguettes?|brioches?)\b/, 'bread'],
];

/**
 * The drawing of a food, from the name the household gave it. An unknown food
 * gets the box: it says « something is here » without pretending to know what.
 */
export function artFor(name: string, spice = false): FoodArt {
  if (spice) return 'spice';

  const folded = fold(name);
  const rule = RULES.find(([pattern]) => pattern.test(folded));

  return undefined === rule ? 'box' : rule[1];
}
