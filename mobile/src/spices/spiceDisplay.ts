/**
 * Les épices telles qu'on les lit : doses, gestes, niveau d'un pot, reconnaissance d'un libellé saisi.
 *
 * TypeScript pur (testé par `node:test`) : aucun import React Native ni Expo. Le serveur reste la
 * source de vérité (niveau, substitut, associations) ; ce module ne fait que les écrire en français.
 */
import type { Recipe, RecipePlan, RecipeSpice, ReferenceSpice, SpiceAdviceLine, SpiceLevelValue } from '../api/types.ts';
import { spicesForStep } from '../recipes/recipeSteps.ts';

const FRACTIONS: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾' };

const MEASURES: Record<string, { one: string; many: string }> = {
  pinch: { one: 'pincée', many: 'pincées' },
  teaspoon: { one: 'c. à café', many: 'c. à café' },
  tablespoon: { one: 'c. à soupe', many: 'c. à soupe' },
};

/** « ½ c. à café », « 1 ½ c. à soupe », « 2 pincées » ; une quantité hors des quarts s'écrit en décimal. */
export function doseLabel(amount: number, measure: string): string {
  const unit = MEASURES[measure];
  if (unit === undefined || !Number.isFinite(amount) || amount <= 0) {
    return '';
  }

  const quarters = Math.round(amount * 4) / 4;
  let quantity: string;
  if (Math.abs(amount - quarters) < 0.05) {
    const whole = Math.floor(quarters);
    const fraction = FRACTIONS[quarters - whole];
    quantity = [whole > 0 ? String(whole) : '', fraction ?? ''].filter(Boolean).join(' ');
  } else {
    quantity = String(Math.round(amount * 10) / 10).replace('.', ',');
  }

  return `${quantity} ${amount > 1 ? unit.many : unit.one}`;
}

const TECHNIQUES: Record<string, string> = {
  toast_dry: 'Faire griller à sec',
  bloom_in_fat: 'Faire chauffer dans la matière grasse',
  simmer_in: 'Laisser mijoter dans la sauce',
  stir_in_off_heat: 'Ajouter hors du feu',
  sprinkle_to_serve: 'Saupoudrer au moment de servir',
  rub_or_marinate: 'Frotter ou faire mariner',
};

/** Le geste en mots simples ; `null` pour une valeur que l'application ne connaît pas. */
export function techniqueLabel(technique: unknown): string | null {
  return typeof technique === 'string' && Object.hasOwn(TECHNIQUES, technique) ? TECHNIQUES[technique] : null;
}

/** Les cinq niveaux qu'on choisit d'un appui, du plein au presque vide (« Vide » se lit seulement). */
export const ADJUSTABLE_LEVELS: SpiceLevelValue[] = ['full', 'three_quarters', 'half', 'quarter', 'almost_empty'];

const LEVELS: Record<string, { filled: number; label: string }> = {
  full: { filled: 5, label: 'Plein' },
  three_quarters: { filled: 4, label: 'Trois quarts' },
  half: { filled: 3, label: 'Moitié' },
  quarter: { filled: 2, label: 'Un quart' },
  almost_empty: { filled: 1, label: 'Presque vide' },
  empty: { filled: 0, label: 'Vide' },
};

export interface LevelGauge {
  filled: number;
  total: 5;
  label: string;
}

/** La jauge d'un pot : segments pleins sur cinq et libellé ; `null` pour un niveau inconnu. */
export function levelGauge(level: unknown): LevelGauge | null {
  if (typeof level !== 'string' || !Object.hasOwn(LEVELS, level)) {
    return null;
  }

  return { filled: LEVELS[level].filled, total: 5, label: LEVELS[level].label };
}

/** Des mots entiers, sans accent ni majuscule ni pluriel : « Paprikas » et « paprika » sont le même mot. */
function wordsOf(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => (word.length > 3 ? word.replace(/[sx]$/, '') : word));
}

function containsRun(words: string[], run: string[]): boolean {
  for (let start = 0; start + run.length <= words.length; start += 1) {
    if (run.every((word, offset) => words[start + offset] === word)) {
      return true;
    }
  }

  return false;
}

/**
 * L'épice du référentiel que désigne un libellé saisi, ou `null`.
 *
 * Un nom (libellé ou synonyme) doit apparaître en mots entiers : « poivron » n'est pas « poivre ».
 * Quand plusieurs noms conviennent, le plus long l'emporte (« poivre blanc » avant « poivre »).
 */
export function recognizeSpice(label: string, referenceSpices: ReferenceSpice[] | null | undefined): ReferenceSpice | null {
  if (typeof label !== 'string' || !Array.isArray(referenceSpices)) {
    return null;
  }

  const typed = wordsOf(label);
  let best: ReferenceSpice | null = null;
  let bestLength = 0;
  for (const spice of referenceSpices) {
    const names = [spice.label, ...(Array.isArray(spice.synonyms) ? spice.synonyms : [])];
    for (const name of names) {
      const run = wordsOf(String(name));
      if (run.length > bestLength && containsRun(typed, run)) {
        best = spice;
        bestLength = run.length;
      }
    }
  }

  return best;
}

export interface SpiceStepLine {
  label: string;
  dose: string;
  technique: string | null;
  /** La phrase du modèle : comment s'y prendre, en mots simples. */
  how: string;
}

function stepLine(spice: RecipeSpice): SpiceStepLine {
  return {
    label: spice.label,
    dose: doseLabel(spice.amount, spice.measure),
    technique: techniqueLabel(spice.technique),
    how: typeof spice.how === 'string' ? spice.how : '',
  };
}

/** Les épices qui entrent à l'étape `index` (base 0), dose et geste écrits ; `[]` pour une recette v1. */
export function spiceLinesForStep(recipe: Pick<Recipe, 'spices'>, index: number): SpiceStepLine[] {
  return spicesForStep(recipe, index).map(stepLine);
}

/** « ½ c. à café de cumin. Faire chauffer dans la matière grasse »: a spice at its step. */
export function spiceDoseText(line: SpiceStepLine): string {
  const name = line.label.slice(1) === line.label.slice(1).toLowerCase() ? line.label.toLowerCase() : line.label;
  const link = /^[aeiouyhàâéèêîôû]/i.test(name) ? "d'" : 'de ';

  return [line.dose ? `${line.dose} ${link}${name}` : line.label, line.technique].filter(Boolean).join('. ');
}

export interface SpiceSectionLine extends SpiceStepLine {
  /** « À l'étape 3 » ; `null` quand l'épice n'a pas d'étape. */
  moment: string | null;
  /** Le niveau du pot (« Moitié ») ou « Pas dans le stock » ; `null` quand le plan ne dit rien. */
  stock: string | null;
  /** What to know before starting: no jar, or nearly nothing left in it. `null` when there is enough. */
  warning: string | null;
  /** « À défaut : paprika fumé, dans votre stock » ; `null` sans substitut. */
  substitute: string | null;
  pairsWith: string[];
}

function adviceFor(spice: RecipeSpice, plan: Pick<RecipePlan, 'spiceAdvice'> | null | undefined): SpiceAdviceLine | null {
  const advice: unknown = plan?.spiceAdvice;
  if (!Array.isArray(advice)) {
    return null;
  }
  const lines = advice.filter((line): line is SpiceAdviceLine => typeof line === 'object' && line !== null);

  return (
    lines.find((line) => line.label === spice.label && (line.key ?? '') === (spice.key ?? '')) ??
    lines.find((line) => line.label === spice.label) ??
    null
  );
}

function warningFor(advice: SpiceAdviceLine | null, gauge: LevelGauge | null): string | null {
  if (advice === null) return null;
  if (!advice.inStock) return "Vous n'en avez pas";
  return gauge !== null && gauge.filled <= 1 ? `Pot ${gauge.label.toLowerCase()}` : null;
}

/** Une ligne par épice du plat : dose, moment, geste, niveau en stock, substitut et associations. */
export function spiceSection(
  recipe: Pick<Recipe, 'spices'>,
  plan: Pick<RecipePlan, 'spiceAdvice'> | null | undefined,
): SpiceSectionLine[] {
  const spices: unknown = recipe?.spices;
  if (!Array.isArray(spices)) {
    return [];
  }

  return (spices as RecipeSpice[]).map((spice) => {
    const advice = adviceFor(spice, plan);
    const gauge = advice !== null && advice.inStock ? levelGauge(advice.level) : null;

    return {
      ...stepLine(spice),
      moment: spice.step > 0 ? `À l’étape ${spice.step}` : null,
      stock: advice === null ? null : advice.inStock ? (gauge?.label ?? null) : 'Pas dans le stock',
      warning: warningFor(advice, gauge),
      substitute:
        advice?.substitute != null ? `À défaut : ${advice.substitute.label.toLowerCase()}, dans votre stock` : null,
      pairsWith: Array.isArray(advice?.pairsWith) ? advice.pairsWith : [],
    };
  });
}

/** Ce qu'une ligne de confirmation dit à l'utilisateur : le niveau du pot pour une épice, la quantité sinon. */
export function confirmationLineText(line: {
  label: string;
  applied: number;
  unit: string;
  quantityWasEstimated: boolean;
  spiceLevelAfter?: string;
}): string {
  const gauge = levelGauge(line.spiceLevelAfter);
  if (gauge !== null) {
    return `${line.label} : niveau ${gauge.label.toLowerCase()}`;
  }

  return `${line.label} : ${line.applied} ${line.unit}${line.quantityWasEstimated ? ' (quantité estimée, à vérifier)' : ''}`;
}
