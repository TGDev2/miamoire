import type { FoodArt } from './art.ts';

const DIACRITICS = new RegExp('[\\u0300-\\u036f]', 'g');

export function fold(value: string): string {
  return value.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(DIACRITICS, '');
}

type Rule<Art> = readonly [RegExp, Art];

/**
 * What the name is first of all, wherever it says it: a jar, a tin, a mix. These
 * come before the foods they contain. A wrong drawing is worse than the plain box.
 */
const FORMS: ReadonlyArray<Rule<FoodArt>> = [
  [/\b(beurres? de cacahuetes?|laits? (de coco|d'amandes?|de soja|d'avoine)|pains? d'epices?|chocolats?|chips|cremes? (dessert|de marrons?|glacees?))\b/, 'box'],
  // « Sauce tomate », « sauce pour nouilles »: a jar, not what it goes with.
  [/^sauces?\b/, 'can'],
  [/\b(gratins?|restes?|lasagnes?|quiches?|plats? prepares?)\b/, 'leftovers'],
  [/\b(conserves?|boites? de|pois chiches?|lentilles?|haricots? rouges?|concentre)\b/, 'can'],
];

const POULTRY = '(poulets?|dindes?|dindonneaux?|volailles?|canards?|pintades?)';

/**
 * The foods. The one named first wins: « Filet mignon et riz » is a meat. Two
 * rules starting at the same word: the first of the list, so the precise name
 * comes before the word it contains.
 */
export const FOODS: ReadonlyArray<Rule<FoodArt>> = [
  [new RegExp(`\\b((escalopes?|filets?|cuisses?|blancs?|aiguillettes?|eminces?|rotis?|pilons?|ailes?) (de |d'))?${POULTRY}\\b`), 'meat'],
  [/\b(petits? pois)\b/, 'peas'],
  [/\b(haricots? (verts?|beurre|plats?)|asperges?)\b/, 'beans'],
  [/\b(pommes? (de terre|noisettes?|dauphines?|rissolees?)|patates?|frites?|puree|rostis?)\b/, 'potato'],
  [/\bchoux?[- ]fleurs?\b/, 'cauliflower'],
  [/\b(brocolis?|romanesco)\b/, 'broccoli'],
  [/\b(epinards?|salades?|laitues?|roquettes?|mache|basilic|choux?|blettes?|poireaux?|endives?)\b/, 'spinach'],
  [/\b(oignons?|echalotes?|ails?)\b/, 'onion'],
  [/\b(champignons?|cepes?|girolles?|pleurotes?)\b/, 'mushroom'],
  [/\bmais\b/, 'corn'],
  [/\b(courgettes?|concombres?)\b/, 'zucchini'],
  [/\b(yaourts?|yogourts?|petits? suisses?|skyrs?|fromages? blancs?)\b/, 'yogurt'],
  // « Crème » alone or as a dairy: neither « crème dessert » nor « crème de marrons ».
  [/^cremes?$|\bcremes? (fraiches?|liquides?|epaisses?|entieres?|legeres?|fluides?|semi-epaisses?)\b|\b(mascarpone|ricotta)\b/, 'cream'],
  [/\b(comtes?|fromages?|emmental|gruyere|parmesan|mozzarella|cheddar|camembert|brie|feta|chevre|raclette|reblochon|roquefort|boursin)\b/, 'cheese'],
  [/\b((filets?|paves?|darnes?|dos) de )?(saumons?|truites?|thon|cabillauds?|colins?|lieu|merlus?|poissons?)\b/, 'salmon'],
  [/\b(saucisses?|saucissons?|merguez|chipolatas?|crepinettes?|boudins?|chorizo|knacks?)\b/, 'sausage'],
  [/\b(filets? mignons?|boeufs?|porcs?|veau|agneau|escalopes?|steaks?|jambons?|lardons?|bacon|viandes?|paupiettes?|cotes?|cotelettes?|entrecotes?|bavettes?|rotis?|gigots?|echines?)\b/, 'steak'],
  [/\bcarottes?\b/, 'carrot'],
  [/\btomates?\b/, 'tomato'],
  [/\b(pates|tagliatelles?|spaghettis?|penne|coquillettes?|macaronis?|fusilli|nouilles?|linguine|farfalles?|gnocchis?|crozets?|raviolis?|ravioles?|vermicelles?)\b/, 'pasta'],
  [/\boeufs?\b/, 'eggs'],
  [/\b(riz|semoule|quinoa|boulgour|ble)\b/, 'rice'],
  [/\blaits?\b/, 'milk'],
  [/\bbeurres?\b/, 'butter'],
  [/\b(pains?|baguettes?|brioches?)\b/, 'bread'],
  [/\b(huiles?|vinaigres?|vins?|sirops?)\b/, 'bottle'],
  [/\b(pommes?|poires?|peches?|nectarines?|fruits?)\b/, 'fruit'],
];

/** The rule whose words come first in the text; at the same place, the first of the list. */
export function firstNamed<Art>(rules: ReadonlyArray<Rule<Art>>, folded: string): { art: Art; at: number } | null {
  let best: { art: Art; at: number } | null = null;
  for (const [pattern, art] of rules) {
    const at = folded.search(pattern);
    if (at >= 0 && (null === best || at < best.at)) best = { art, at };
  }

  return best;
}

/**
 * The drawing of a food, from the name the household gave it. An unknown food
 * gets the box: it says « something is here » without pretending to know what.
 */
export function artFor(name: string, spice = false): FoodArt {
  if (spice) return 'spice';

  const folded = fold(name);

  return FORMS.find(([pattern]) => pattern.test(folded))?.[1] ?? firstNamed(FOODS, folded)?.art ?? 'box';
}
