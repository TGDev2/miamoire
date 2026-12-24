import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Le module est chargé à la demande : chaque test échoue seul, en nommant le module absent.
const spiceDisplay = () => import('./spiceDisplay.ts');

/** Espaces insécables et apostrophes typographiques ramenés à leur forme simple : le contrat ne les distingue pas. */
function plain(text) {
  return String(text).replace(/[  ]/g, ' ').replace(/[’ʼ]/g, "'");
}

/** Toutes les chaînes d'une valeur (une ligne rendue peut être un texte ou un objet : le contrat ne nomme pas ses champs). */
function stringsOf(value) {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsOf);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(stringsOf);
  }

  return [];
}

/** Le texte d'une ligne, en minuscules, pour chercher une mention sans dépendre de la casse. */
function textOf(line) {
  return plain(stringsOf(line).join(' | ')).toLowerCase();
}

/** La liste de lignes rendue : le résultat lui-même, ou la seule propriété qui soit un tableau. */
function linesOf(result) {
  if (Array.isArray(result)) {
    return result;
  }

  return Object.values(result ?? {}).find(Array.isArray);
}

/** La ligne qui parle de l'épice `name` (le contrat ne fixe pas l'ordre des lignes). */
function lineAbout(lines, name) {
  return lines.find((line) => textOf(line).includes(name.toLowerCase()));
}

// --- Données : ce que servent /api/reference, les recettes v2 et plan.spiceAdvice ----------------

const REFERENCE_SPICES = [
  { id: 'cumin', label: 'Cumin moulu', synonyms: ['cumin', 'cumin en poudre'], kind: 'spice' },
  { id: 'paprika', label: 'Paprika', synonyms: ['paprika doux', 'paprika en poudre'], kind: 'spice' },
  { id: 'paprika-fume', label: 'Paprika fumé', synonyms: ['pimenton'], kind: 'spice' },
  { id: 'poivre-noir', label: 'Poivre noir', synonyms: ['poivre', 'poivre moulu'], kind: 'spice' },
  { id: 'persil', label: 'Persil séché', synonyms: ['persil séché', 'persil sec'], kind: 'herb' },
];

const RECIPE_V2 = {
  recipeName: 'Pois chiches rôtis',
  servings: 2,
  steps: ['Couper les légumes.', 'Chauffer l’huile et ajouter le cumin.', 'Saupoudrer de paprika.', 'Servir.'],
  spices: [
    {
      label: 'Cumin moulu',
      key: 'cumin',
      amount: 0.5,
      measure: 'teaspoon',
      step: 2,
      technique: 'bloom_in_fat',
      how: 'Dans l’huile chaude, 30 secondes.',
    },
    {
      label: 'Paprika',
      key: '',
      amount: 1,
      measure: 'pinch',
      step: 3,
      technique: 'sprinkle_to_serve',
      how: 'Au dernier moment.',
    },
  ],
};

const RECIPE_V1 = {
  recipeName: 'Soupe',
  servings: 2,
  steps: ['Cuire les légumes.', 'Mixer.'],
};

const PLAN = {
  status: 'ready',
  reason: null,
  lines: [],
  checkedExclusions: [],
  evaluatedAt: '2026-12-20T10:00:00+00:00',
  spiceAdvice: [
    {
      label: 'Cumin moulu',
      key: 'cumin',
      inStock: true,
      level: 'half',
      pairsWith: ['carotte', 'lentille'],
      substitute: null,
    },
    {
      label: 'Paprika',
      key: '',
      inStock: false,
      level: null,
      pairsWith: ['poulet', 'tomate'],
      substitute: { key: 'paprika-fume', label: 'Paprika fumé', level: 'full' },
    },
  ],
};

// --- doseLabel ------------------------------------------------------------------------------------

test('doseLabel écrit les doses en fractions et en français', async () => {
  const { doseLabel } = await spiceDisplay();

  const expected = [
    [0.25, 'teaspoon', '¼ c. à café'],
    [0.5, 'teaspoon', '½ c. à café'],
    [1, 'teaspoon', '1 c. à café'],
    [1.5, 'tablespoon', '1 ½ c. à soupe'],
    [1, 'pinch', '1 pincée'],
    [2, 'pinch', '2 pincées'],
    [0.75, 'teaspoon', '¾ c. à café'],
  ];

  for (const [amount, measure, label] of expected) {
    assert.equal(plain(doseLabel(amount, measure)), label, `doseLabel(${amount}, ${measure})`);
  }
});

// --- techniqueLabel -------------------------------------------------------------------------------

test('techniqueLabel rend « Faire chauffer dans la matière grasse » pour bloom_in_fat', async () => {
  const { techniqueLabel } = await spiceDisplay();

  assert.equal(plain(techniqueLabel('bloom_in_fat')), 'Faire chauffer dans la matière grasse');
});

test('techniqueLabel rend une phrase française distincte pour chacune des six valeurs', async () => {
  const { techniqueLabel } = await spiceDisplay();
  const techniques = ['toast_dry', 'bloom_in_fat', 'simmer_in', 'stir_in_off_heat', 'sprinkle_to_serve', 'rub_or_marinate'];

  const labels = techniques.map((technique) => techniqueLabel(technique));

  for (const [position, label] of labels.entries()) {
    assert.equal(typeof label, 'string', `${techniques[position]} doit rendre un texte`);
    assert.ok(label.trim().length > 0, `${techniques[position]} doit rendre un texte non vide`);
    assert.ok(!label.includes('_'), `${techniques[position]} ne doit pas rendre la valeur technique : ${label}`);
  }
  assert.equal(new Set(labels).size, techniques.length, 'chaque geste a sa propre phrase');
});

test('techniqueLabel rend null, sans exception, pour une valeur inconnue', async () => {
  const { techniqueLabel } = await spiceDisplay();

  assert.equal(techniqueLabel('fry_in_butter'), null);
  assert.equal(techniqueLabel(''), null);
  assert.equal(techniqueLabel(undefined), null);
  assert.equal(techniqueLabel(null), null);
});

// --- levelGauge -----------------------------------------------------------------------------------

test('levelGauge rend les segments remplis sur cinq et le libellé de chaque niveau', async () => {
  const { levelGauge } = await spiceDisplay();

  const expected = [
    ['full', 5, 'Plein'],
    ['three_quarters', 4, 'Trois quarts'],
    ['half', 3, 'Moitié'],
    ['quarter', 2, 'Un quart'],
    ['almost_empty', 1, 'Presque vide'],
    ['empty', 0, 'Vide'],
  ];

  for (const [level, filled, label] of expected) {
    const gauge = levelGauge(level);
    assert.ok(gauge, `levelGauge(${level}) ne doit pas être null`);
    assert.equal(gauge.filled, filled, `segments remplis de ${level}`);
    assert.equal(gauge.total, 5, `segments au total de ${level}`);
    assert.equal(plain(gauge.label), label, `libellé de ${level}`);
  }
});

test('levelGauge rend null pour un niveau inconnu', async () => {
  const { levelGauge } = await spiceDisplay();

  assert.equal(levelGauge('overflowing'), null);
  assert.equal(levelGauge(''), null);
  assert.equal(levelGauge(undefined), null);
});

// --- recognizeSpice -------------------------------------------------------------------------------

test('recognizeSpice reconnaît « Cumin moulu » et « paprikas »', async () => {
  const { recognizeSpice } = await spiceDisplay();

  assert.ok(recognizeSpice('Cumin moulu', REFERENCE_SPICES), '« Cumin moulu » est une épice');
  assert.ok(recognizeSpice('paprikas', REFERENCE_SPICES), '« paprikas » (pluriel) est une épice');
});

test('recognizeSpice ignore la casse et les accents', async () => {
  const { recognizeSpice } = await spiceDisplay();

  assert.ok(recognizeSpice('CUMIN MOULU', REFERENCE_SPICES), 'majuscules');
  assert.ok(recognizeSpice('paprika fume', REFERENCE_SPICES), 'accent absent : « Paprika fumé »');
  assert.ok(recognizeSpice('Paprika Fumé', REFERENCE_SPICES), 'accent et casse présents');
});

test('recognizeSpice compare par mots entiers : « poivron » n\'est pas du poivre', async () => {
  const { recognizeSpice } = await spiceDisplay();

  assert.ok(recognizeSpice('poivre', REFERENCE_SPICES), '« poivre » est une épice');
  assert.equal(recognizeSpice('poivron', REFERENCE_SPICES), null);
  assert.equal(recognizeSpice('cuminade', REFERENCE_SPICES), null);
});

test('recognizeSpice ne prend pas « persil frais » pour une épice', async () => {
  const { recognizeSpice } = await spiceDisplay();

  assert.equal(recognizeSpice('persil frais', REFERENCE_SPICES), null);
});

// --- spiceLinesForStep ----------------------------------------------------------------------------

test('spiceLinesForStep rend l\'épice de l\'étape avec sa dose et son geste formatés', async () => {
  const { spiceLinesForStep } = await spiceDisplay();

  const lines = spiceLinesForStep(RECIPE_V2, 1);

  assert.ok(Array.isArray(lines), 'une liste de lignes');
  assert.equal(lines.length, 1, 'une seule épice entre à l\'étape 2');
  const text = textOf(lines[0]);
  assert.ok(text.includes('cumin'), text);
  assert.ok(text.includes('½ c. à café'), text);
  assert.ok(text.includes('faire chauffer dans la matière grasse'), text);
});

test('spiceLinesForStep suit l\'index de l\'étape, en base 0', async () => {
  const { spiceLinesForStep } = await spiceDisplay();

  const third = spiceLinesForStep(RECIPE_V2, 2);

  assert.equal(third.length, 1, 'une seule épice entre à l\'étape 3');
  assert.ok(textOf(third[0]).includes('paprika'), textOf(third[0]));
  assert.ok(textOf(third[0]).includes('1 pincée'), textOf(third[0]));
  assert.deepEqual(spiceLinesForStep(RECIPE_V2, 0), [], 'aucune épice à l\'étape 1');
  assert.deepEqual(spiceLinesForStep(RECIPE_V2, 3), [], 'aucune épice à l\'étape 4');
});

test('spiceLinesForStep rend [] pour une recette v1', async () => {
  const { spiceLinesForStep } = await spiceDisplay();

  assert.deepEqual(spiceLinesForStep(RECIPE_V1, 0), []);
  assert.deepEqual(spiceLinesForStep(RECIPE_V1, 1), []);
});

// --- spiceSection ---------------------------------------------------------------------------------

test('spiceSection rend une ligne par épice du plat avec dose, moment et geste', async () => {
  const { spiceSection } = await spiceDisplay();

  const lines = linesOf(spiceSection(RECIPE_V2, PLAN));

  assert.ok(Array.isArray(lines), 'une liste de lignes');
  assert.equal(lines.length, 2, 'une ligne par épice du plat');

  const cumin = textOf(lineAbout(lines, 'cumin'));
  assert.ok(cumin.includes('½ c. à café'), cumin);
  assert.ok(cumin.includes("à l'étape 2"), cumin);
  assert.ok(cumin.includes('faire chauffer dans la matière grasse'), cumin);

  const paprika = textOf(lineAbout(lines, 'paprika'));
  assert.ok(paprika.includes('1 pincée'), paprika);
  assert.ok(paprika.includes("à l'étape 3"), paprika);
});

test('spiceSection donne le niveau en stock d\'une épice que le foyer a', async () => {
  const { spiceSection } = await spiceDisplay();

  const cumin = textOf(lineAbout(linesOf(spiceSection(RECIPE_V2, PLAN)), 'cumin'));

  assert.ok(cumin.includes('moitié'), `le pot est à moitié : ${cumin}`);
  assert.ok(!cumin.includes('pas dans le stock'), cumin);
});

test('spiceSection dit « Pas dans le stock » et propose le substitut du stock', async () => {
  const { spiceSection } = await spiceDisplay();

  const paprika = textOf(lineAbout(linesOf(spiceSection(RECIPE_V2, PLAN)), 'paprika'));

  assert.ok(paprika.includes('pas dans le stock'), paprika);
  assert.ok(paprika.includes('à défaut : paprika fumé, dans votre stock'), paprika);
});

test('spiceSection donne les associations de l\'épice', async () => {
  const { spiceSection } = await spiceDisplay();

  const cumin = textOf(lineAbout(linesOf(spiceSection(RECIPE_V2, PLAN)), 'cumin'));

  assert.ok(cumin.includes('carotte'), cumin);
  assert.ok(cumin.includes('lentille'), cumin);
});

// --- types.ts : lecture du source -----------------------------------------------------------------

const TYPES_SOURCE = readFileSync(new URL('../api/types.ts', import.meta.url), 'utf8');

/** Le corps `{ … }` de `export interface <name>`, commentaires retirés, ou null. */
function interfaceBody(name) {
  const source = TYPES_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const start = source.search(new RegExp(`export interface ${name}\\b`));
  if (start === -1) {
    return null;
  }
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    if (source[at] === '{') {
      depth += 1;
    } else if (source[at] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open, at + 1);
      }
    }
  }

  return null;
}

/** Vrai si l'interface déclare la propriété `field`, facultative ou non (`optionalOnly` : facultative seulement). */
function declares(name, field, { optionalOnly = false } = {}) {
  const body = interfaceBody(name);
  assert.ok(body, `l'interface ${name} est introuvable dans types.ts`);

  return new RegExp(`^\\s*${field}${optionalOnly ? '\\?' : '\\??'}\\s*:`, 'm').test(body);
}

test('le lecteur de types.ts reconnaît des déclarations qui existent déjà (témoin positif)', () => {
  assert.ok(declares('StockItem', 'quantityIsEstimated'));
  assert.ok(declares('Reference', 'fillLevels'));
  assert.ok(declares('RecipePlan', 'checkedExclusions'));
  assert.ok(declares('Recipe', 'spices', { optionalOnly: true }));
  assert.ok(!declares('StockItem', 'nonExistentField'));
});

test('types.ts déclare StockItem.spice, facultatif', () => {
  assert.ok(declares('StockItem', 'spice', { optionalOnly: true }), 'StockItem.spice?');
});

test('types.ts déclare Reference.spiceLevels et Reference.spices, facultatifs', () => {
  assert.ok(declares('Reference', 'spiceLevels', { optionalOnly: true }), 'Reference.spiceLevels?');
  assert.ok(declares('Reference', 'spices', { optionalOnly: true }), 'Reference.spices?');
});

test('types.ts déclare RecipePlan.spiceAdvice, facultatif', () => {
  assert.ok(declares('RecipePlan', 'spiceAdvice', { optionalOnly: true }), 'RecipePlan.spiceAdvice?');
});

test('types.ts déclare SpiceLevelValue avec les cinq niveaux réglables, sans « empty »', () => {
  const match = TYPES_SOURCE.match(/export type SpiceLevelValue\s*=([^;]+);/);

  assert.ok(match, 'export type SpiceLevelValue est absent de types.ts');
  const literals = [...match[1].matchAll(/'([a-z_]+)'/g)].map((found) => found[1]).sort();
  assert.deepEqual(literals, ['almost_empty', 'full', 'half', 'quarter', 'three_quarters']);
});

test('a jar is only mentioned when it is missing or nearly empty', async () => {
  const { spiceSection } = await spiceDisplay();
  const recipe = { spices: [{ label: 'Cumin', key: 'cumin', amount: 1, measure: 'pinch', technique: 'toast_dry', step: 1, how: '' }] };
  const warning = (line) => spiceSection(recipe, { spiceAdvice: [{ label: 'Cumin', key: 'cumin', ...line }] })[0].warning;

  assert.equal(warning({ inStock: true, level: 'full' }), null);
  assert.equal(warning({ inStock: true, level: 'almost_empty' }), 'Pot presque vide');
  assert.equal(warning({ inStock: false }), "Vous n'en avez pas");
});

test('a spice at its step reads as a sentence', async () => {
  const { spiceDoseText } = await spiceDisplay();
  assert.equal(spiceDoseText({ label: 'Thym', dose: '1 c. à café', technique: 'Frotter', how: '' }), '1 c. à café de thym. Frotter');
  assert.equal(spiceDoseText({ label: 'Origan', dose: '1 pincée', technique: null, how: '' }), "1 pincée d'origan");
  assert.equal(spiceDoseText({ label: 'Curry', dose: '', technique: null, how: '' }), 'Curry');
});
