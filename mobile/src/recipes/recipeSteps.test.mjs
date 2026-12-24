import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Les modules sont chargés à la demande : chaque test échoue seul, en nommant le module absent.
const durations = () => import('./durations.ts');
const recipeSteps = () => import('./recipeSteps.ts');

const NBSP = ' ';

/**
 * La liste d'étapes rendue par readSteps : le contrat ne nomme pas cette propriété, c'est la seule qui soit un tableau
 * (structured et reason sont des valeurs simples).
 */
function listOf(read) {
  return Object.values(read).find(Array.isArray);
}

/** Les valeurs de l'énumération que portent les étapes : elles ne sont jamais le texte d'une étape. */
const ENUM_WORDS = new Set(['text', 'structure', 'active', 'passive', 'none', 'oven', 'microwave', 'blender']);

/** Le texte d'une étape : la valeur texte de l'étape qui n'est pas un mot d'énumération (le contrat ne nomme pas le champ). */
function textOf(step) {
  return Object.values(step).find((value) => typeof value === 'string' && !ENUM_WORDS.has(value));
}

/** Les bornes d'une durée, en secondes, pour comparer sans regarder le reste. */
function bounds(found) {
  return found.map(({ minSeconds, maxSeconds }) => [minSeconds, maxSeconds]);
}

// --- parseDurations : les durées lues dans un texte -------------------------------------------

test('parseDurations lit les durées simples en minutes, heures et secondes', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(bounds(parseDurations('Cuire 10 min.')), [[600, 600]]);
  assert.deepEqual(bounds(parseDurations('Cuire 10 minutes.')), [[600, 600]]);
  assert.deepEqual(bounds(parseDurations('Laisser reposer 2 heures.')), [[7200, 7200]]);
  assert.deepEqual(bounds(parseDurations('Faire chauffer 30 secondes.')), [[30, 30]]);
});

test('parseDurations lit « 1 h 30 », « 1h30 » et « 1 h 30 » avec espaces insécables', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(bounds(parseDurations('Enfourner 1 h 30.')), [[5400, 5400]]);
  assert.deepEqual(bounds(parseDurations('Enfourner 1h30.')), [[5400, 5400]]);
  assert.deepEqual(bounds(parseDurations(`Enfourner 1${NBSP}h${NBSP}30.`)), [[5400, 5400]]);
});

test('parseDurations lit « 1 min 30 » comme 90 secondes', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(bounds(parseDurations('Saisir 1 min 30 de chaque côté.')), [[90, 90]]);
});

test('parseDurations lit une fourchette suivie d\'une unité', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(bounds(parseDurations('Cuire 3 à 4 minutes.')), [[180, 240]]);
  assert.deepEqual(bounds(parseDurations('Cuire 3-4 min.')), [[180, 240]]);
});

test('parseDurations ignore un mot qui précède la durée', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(bounds(parseDurations('Laisser cuire environ 20 min.')), [[1200, 1200]]);
});

test('parseDurations rend le texte trouvé de chaque durée', async () => {
  const { parseDurations } = await durations();

  const found = parseDurations('Cuire 10 min.');

  assert.equal(found.length, 1);
  // Le contrat ne nomme pas ce champ : on cherche, parmi les valeurs texte de la durée, celle qui vient du texte lu.
  const texts = Object.values(found[0]).filter((value) => typeof value === 'string');
  assert.ok(
    texts.some((value) => value.includes('10') && 'Cuire 10 min.'.includes(value)),
    `aucun texte trouvé dans ${JSON.stringify(found[0])}`,
  );
});

test('parseDurations rend les durées dans l\'ordre du texte', async () => {
  const { parseDurations } = await durations();

  const found = parseDurations('Cuire 2 heures, puis 30 secondes, puis 10 min.');

  assert.deepEqual(bounds(found), [[7200, 7200], [30, 30], [600, 600]]);
});

test('parseDurations ne prend ni une température, ni un poids, ni une cuillère, ni des personnes pour une durée', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(parseDurations('Préchauffer le four à 180 °C.'), []);
  assert.deepEqual(parseDurations('Ajouter 200 g de farine.'), []);
  assert.deepEqual(parseDurations('Ajouter 2 c. à soupe d\'huile.'), []);
  assert.deepEqual(parseDurations('Pour 4 personnes.'), []);
});

test('parseDurations ne prend pas un nombre seul pour une durée et rend [] sans durée', async () => {
  const { parseDurations } = await durations();

  assert.deepEqual(parseDurations('Couper en 12 morceaux.'), []);
  assert.deepEqual(parseDurations('12'), []);
  assert.deepEqual(parseDurations('Mélanger et servir.'), []);
  assert.deepEqual(parseDurations(''), []);
});

test('parseDurations ne lit que la durée dans une phrase qui mêle mesures et durée', async () => {
  const { parseDurations } = await durations();

  const found = parseDurations('Préchauffer à 180 °C, ajouter 200 g de farine et cuire 25 min.');

  assert.deepEqual(bounds(found), [[1500, 1500]]);
});

// --- readSteps : une recette v1 -------------------------------------------------------------

/** Une recette enregistrée avant la v2 : des textes, ni `stepDetails` ni `spices`. */
function recipeV1(steps) {
  return {
    recipeName: 'Exemple de forme',
    feasibility: 'feasible',
    servings: 2,
    preparationTime: 20,
    summary: 'Un résumé.',
    includesSideDish: false,
    ingredientsFromInventory: [],
    missingIngredients: [],
    substitutions: [{ original: 'Crème', replacedBy: 'Lait', reason: 'Pas de crème en stock.' }],
    steps,
    stockConsumptionProposal: [],
  };
}

test('readSteps lit une recette v1 : non structurée, raison « none », texte de chaque étape', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(recipeV1(['Première étape.', 'Deuxième étape.']));

  assert.equal(read.structured, false);
  assert.equal(read.reason, 'none');
  assert.deepEqual(
    listOf(read).map(textOf),
    ['Première étape.', 'Deuxième étape.'],
  );
  assert.deepEqual(
    listOf(read).map((step) => step.minutes),
    [null, null],
  );
});

test('readSteps lit la durée d\'une étape v1 dans son texte, en minutes décimales', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(
    recipeV1(['Cuire 10 min.', 'Saisir 1 min 30.', 'Chauffer 30 secondes.', 'Enfourner 1 h 30.', 'Servir.']),
  );

  assert.deepEqual(
    listOf(read).map((step) => step.minutes),
    [10, 1.5, 0.5, 90, null],
  );
  assert.deepEqual(
    listOf(read).slice(0, 4).map((step) => step.minutesSource),
    ['text', 'text', 'text', 'text'],
  );
});

test('readSteps rend la fourchette d\'une étape v1 et prend sa borne basse', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(recipeV1(['Cuire 3 à 4 minutes.']));

  assert.equal(listOf(read)[0].minutes, 3);
  assert.equal(listOf(read)[0].minutesSource, 'text');
  assert.deepEqual(listOf(read)[0].range, { min: 3, max: 4 });
});

// --- readSteps : une recette v2 valide ----------------------------------------------------

function detail(overrides = {}) {
  return { minutes: 0, attention: 'active', after: [], equipment: 'none', ovenTemperature: 0, ...overrides };
}

/** La forme servie par l'API (SPEC §4.2) : textes, détails alignés, épices. */
function recipeV2(steps, stepDetails, spices = []) {
  return { ...recipeV1(steps), stepDetails, spices };
}

const V2_STEPS = [
  'Préchauffer le four à 200 °C.',
  'Éplucher les pommes de terre.',
  'Enfourner les pommes de terre 30 minutes.',
  'Servir.',
];

const V2_DETAILS = [
  detail({ minutes: 10, attention: 'passive', equipment: 'oven', ovenTemperature: 200 }),
  detail({ minutes: 8, attention: 'active' }),
  detail({ minutes: 25, attention: 'passive', after: [1, 2], equipment: 'oven', ovenTemperature: 200 }),
  detail({ minutes: 0, attention: 'active', after: [3] }),
];

test('readSteps lit une recette v2 valide : structurée, détails de chaque étape, indices base 0', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(recipeV2(V2_STEPS, V2_DETAILS));

  assert.equal(read.structured, true);
  assert.deepEqual(
    listOf(read).map(textOf),
    V2_STEPS,
  );
  assert.deepEqual(
    listOf(read).map((step) => step.attention),
    ['passive', 'active', 'passive', 'active'],
  );
  assert.deepEqual(
    listOf(read).map((step) => step.after),
    [[], [], [0, 1], [2]],
  );
  assert.deepEqual(
    listOf(read).map((step) => step.equipment),
    ['oven', 'none', 'oven', 'none'],
  );
  assert.deepEqual(
    listOf(read).map((step) => step.ovenTemperature),
    [200, 0, 200, 0],
  );
});

test('readSteps prend les minutes de la structure quand elles sont > 0, sinon celles du texte', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(recipeV2(V2_STEPS, V2_DETAILS));

  // Étape 3 : le texte dit 30 minutes, la structure 25 : la structure l'emporte.
  assert.equal(listOf(read)[0].minutes, 10);
  assert.equal(listOf(read)[0].minutesSource, 'structure');
  assert.equal(listOf(read)[2].minutes, 25);
  assert.equal(listOf(read)[2].minutesSource, 'structure');
  // Étape 4 : 0 minute et aucune durée dans le texte.
  assert.equal(listOf(read)[3].minutes, null);
});

test('readSteps retombe sur la durée du texte quand la structure donne 0 minute', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(
    recipeV2(['Laisser mijoter 20 min.', 'Servir.'], [detail({ minutes: 0 }), detail({ minutes: 0 })]),
  );

  assert.equal(read.structured, true);
  assert.equal(listOf(read)[0].minutes, 20);
  assert.equal(listOf(read)[0].minutesSource, 'text');
  assert.equal(listOf(read)[1].minutes, null);
});

test('readSteps accepte la limite de 1440 minutes', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(recipeV2(['Laisser lever.'], [detail({ minutes: 1440, attention: 'passive' })]));

  assert.equal(read.structured, true);
  assert.equal(listOf(read)[0].minutes, 1440);
});

// --- readSteps : une structure invalide (SPEC §4.3) ---------------------------------------

const INVALID_STEPS = ['Peler les carottes 5 min.', 'Cuire les carottes 3 à 4 minutes.', 'Servir.'];

const INVALID_CASES = [
  [
    'une dépendance vers une étape inexistante',
    [detail(), detail({ after: [9] }), detail()],
  ],
  [
    'une dépendance vers l\'indice zéro (la numérotation commence à 1)',
    [detail(), detail({ after: [0] }), detail()],
  ],
  [
    'une dépendance vers elle-même',
    [detail(), detail({ after: [2] }), detail()],
  ],
  [
    'un cycle entre deux étapes',
    [detail({ after: [2] }), detail({ after: [1] }), detail()],
  ],
  [
    'un cycle entre trois étapes',
    [detail({ after: [3] }), detail({ after: [1] }), detail({ after: [2] })],
  ],
  [
    'des minutes négatives',
    [detail(), detail({ minutes: -1 }), detail()],
  ],
  [
    'des minutes au-delà de 1440',
    [detail(), detail({ minutes: 1441 }), detail()],
  ],
  [
    'une étape passive à 0 minute',
    [detail(), detail({ attention: 'passive', minutes: 0 }), detail()],
  ],
  [
    'un stepDetails trop court',
    [detail(), detail()],
  ],
  [
    'un stepDetails trop long',
    [detail(), detail(), detail(), detail()],
  ],
];

for (const [label, details] of INVALID_CASES) {
  test(`readSteps abandonne la structure et lit dans l'ordre écrit pour ${label}`, async () => {
    const { readSteps } = await recipeSteps();

    const read = readSteps(recipeV2(INVALID_STEPS, details));

    assert.equal(read.structured, false);
    assert.equal(read.reason, 'invalid');
    assert.deepEqual(
      listOf(read).map(textOf),
      INVALID_STEPS,
    );
    assert.deepEqual(
      listOf(read).map((step) => step.minutes),
      [5, 3, null],
    );
    assert.deepEqual(
      listOf(read).slice(0, 2).map((step) => step.minutesSource),
      ['text', 'text'],
    );
    assert.deepEqual(listOf(read)[1].range, { min: 3, max: 4 });
  });
}

// --- readSteps ne lève jamais d'exception ---------------------------------------------------

test('readSteps ne lève pas d\'exception quand steps est absent ou n\'est pas un tableau', async () => {
  const { readSteps } = await recipeSteps();

  for (const steps of [undefined, null, 'Une seule phrase.', 42, { text: 'Une étape.' }, true]) {
    const recipe = recipeV1(steps);
    if (steps === undefined) {
      delete recipe.steps;
    }

    let read;
    assert.doesNotThrow(() => {
      read = readSteps(recipe);
    }, `steps = ${JSON.stringify(steps)}`);
    assert.ok(Array.isArray(listOf(read)), `steps = ${JSON.stringify(steps)}`);
  }
});

test('readSteps rend une liste vide quand steps est absent', async () => {
  const { readSteps } = await recipeSteps();

  const recipe = recipeV1([]);
  delete recipe.steps;

  assert.deepEqual(listOf(readSteps(recipe)), []);
});

test('readSteps ignore les éléments null, nombres ou objets sans texte et garde ceux qui portent un texte', async () => {
  const { readSteps } = await recipeSteps();

  const read = readSteps(
    recipeV1(['Première.', null, 7, { text: 'Forme brute 5 min.' }, { minutes: 3 }, undefined, 'Dernière.']),
  );

  assert.deepEqual(
    listOf(read).map(textOf),
    ['Première.', 'Forme brute 5 min.', 'Dernière.'],
  );
  assert.equal(listOf(read)[1].minutes, 5);
});

// --- spicesForStep --------------------------------------------------------------------------

const SPICES = [
  { label: 'Paprika', key: 'paprika', amount: 1, measure: 'teaspoon', step: 1, technique: 'toast_dry', how: 'Le torréfier à sec.' },
  { label: 'Cumin moulu', key: 'cumin-moulu', amount: 0.5, measure: 'teaspoon', step: 3, technique: 'bloom_in_fat', how: 'Le faire chauffer 30 secondes dans l\'huile.' },
  { label: 'Sel', key: '', amount: 1, measure: 'pinch', step: 3, technique: 'sprinkle_to_serve', how: 'Au service.' },
  { label: 'Thym', key: 'thym', amount: 1, measure: 'pinch', step: 0, technique: 'simmer_in', how: 'Avec le reste.' },
];

test('spicesForStep rend les épices dont le numéro d\'étape vaut index + 1', async () => {
  const { spicesForStep } = await recipeSteps();
  const recipe = recipeV2(V2_STEPS, V2_DETAILS, SPICES);

  assert.deepEqual(spicesForStep(recipe, 0), [SPICES[0]]);
  assert.deepEqual(spicesForStep(recipe, 2), [SPICES[1], SPICES[2]]);
});

test('spicesForStep rend [] pour une étape sans épice', async () => {
  const { spicesForStep } = await recipeSteps();
  const recipe = recipeV2(V2_STEPS, V2_DETAILS, SPICES);

  assert.deepEqual(spicesForStep(recipe, 1), []);
  assert.deepEqual(spicesForStep(recipe, 3), []);
});

test('spicesForStep rend [] pour une recette v1 sans épices', async () => {
  const { spicesForStep } = await recipeSteps();
  const recipe = recipeV1(['Première étape.', 'Deuxième étape.']);

  assert.deepEqual(spicesForStep(recipe, 0), []);
  assert.deepEqual(spicesForStep(recipe, 1), []);
});

// --- Les écrans, les types et la configuration --------------------------------------------

const readSource = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

for (const file of ['RecipeDetailView.tsx', 'CookMode.tsx']) {
  test(`${file} lit les étapes par readSteps et plus directement dans recipe.steps`, () => {
    const source = readSource(`./${file}`);

    assert.ok(!source.includes('recipe.steps.map'), 'recipe.steps.map est encore lu');
    assert.ok(!source.includes('recipe.steps.length'), 'recipe.steps.length est encore lu');
    assert.match(source, /import\s*\{[^}]*\breadSteps\b[^}]*\}\s*from\s*['"][^'"]*recipeSteps(\.ts)?['"]/);
  });
}

test('le type Recipe déclare stepDetails et spices, optionnels', () => {
  const types = readSource('../api/types.ts');
  const recipe = types.match(/export interface Recipe \{([\s\S]*?)\n\}/);

  assert.ok(recipe, 'interface Recipe introuvable');
  assert.match(recipe[1], /\bstepDetails\?\s*:/);
  assert.match(recipe[1], /\bspices\?\s*:/);
});

test('tsconfig.json autorise l\'import d\'une extension .ts', () => {
  const tsconfig = JSON.parse(readSource('../../tsconfig.json'));

  assert.equal(tsconfig.compilerOptions.allowImportingTsExtensions, true);
});

test('a number and its unit stay together on the screen', async () => {
  const { stepText } = await recipeSteps();
  assert.equal(stepText('Coupez en dés de 3 cm, 20 minutes à 200 °C.'), 'Coupez en dés de 3\u00a0cm, 20\u00a0minutes à 200\u00a0°C.');
  assert.equal(stepText('Ajoutez 2 grosses cuillères.'), 'Ajoutez 2 grosses cuillères.');
});
