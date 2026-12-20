import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toggleStep } from '../cooking/cookingProgress.ts';
import { readSteps } from '../recipes/recipeSteps.ts';
import { startTimer, timerLabel } from '../timers/timerRules.ts';
import { formatRemaining, timerButtonFor, trayItems } from '../timers/timerTray.ts';
import { planTimeline } from './schedule.ts';

// Le module est chargé à la demande : tant qu'il manque, chaque test échoue en nommant timelineView.ts.
const timelineModule = () => import('./timelineView.ts');

/*
 * Ce que ces tests passent et lisent (le contrat ne nomme que timelineView, actionsForStart, applyTimerDone,
 * TIMELINE_REFRESH_MS, endLabel, parallel et notice) :
 *
 * - timelineView(input) reçoit l'entrée de planTimeline : { steps: readSteps(recipe), progress, now }, avec
 *   progress = { done: booléen par étape, startedAt: { [indice]: ms }, timers: { [indice]: { endsAt } } }.
 *   Les mêmes faits sont aussi passés sous la forme de l'application, dans la même entrée : recipe (la recette
 *   servie), session (CookingSession : stepsDone, stepStartedAt) et timers (les Timer qui tournent). Une
 *   implémentation lit l'une ou l'autre forme.
 * - Les blocs sont une liste (un tableau, propriété au choix) dont les éléments portent leur titre en français
 *   (« Commencez par », « Maintenant », « En fond ») et le texte de leurs étapes, dans des chaînes (à plat ou
 *   imbriquées). La ligne « Ensuite » est une chaîne de la vue, dans un bloc ou à côté.
 * - Une étape est « montrée » quand une chaîne contient son texte (casse et point final ignorés).
 * - Le temps restant d'un minuteur est montré par une chaîne contenant ses minutes (« 27:00 », « 27 min ») ou par
 *   un nombre égal au reste en ms.
 * - actionsForStart(step) reçoit l'étape lue (readSteps) complétée de son indice et de sa place dans la frise.
 *   Le lancement du minuteur se reconnaît à sa durée en ms (celle du bouton de timerButtonFor) ; l'enregistrement
 *   de l'heure de début, à une clé ou une chaîne contenant « start » (startedAt, recordStart, stepStartedAt…).
 * - Les heures sont locales : `now` est construit avec new Date(année, mois, jour, heure, minute).
 */

const MIN = 60_000;
const at = (hour, minute) => new Date(2026, 11, 19, hour, minute).getTime();

const NOTICE =
  'Cette recette ne dit pas quelles étapes peuvent se faire en même temps : la frise suit l\'ordre écrit.';

/** Une recette v2 servie. Chaque ligne : [texte, minutes, attention, after (base 1), équipement, température]. */
function recipeV2(rows) {
  return {
    recipeName: 'Légumes rôtis, sauce au yaourt',
    steps: rows.map(([text]) => text),
    stepDetails: rows.map(([, minutes, attention, after = [], equipment = 'none', ovenTemperature = 0]) => ({
      minutes,
      attention,
      after,
      equipment,
      ovenTemperature,
    })),
    spices: [],
  };
}

const PREHEAT = 0;
const CUT = 1;
const BAKE = 2;
const SAUCE = 3;
const SERVE = 4;

/**
 * Fin calculée à la main (et vérifiée par planTimeline) : tout de suite à 19 h 00, le four (passive) et la
 * découpe (active) commencent ; l'enfournement suit de 19 h 10 à 19 h 40 ; la sauce finit à 19 h 40 ;
 * le service de 19 h 40 à 19 h 45.
 */
const ROAST = recipeV2([
  ['Préchauffer le four à 200 °C.', 10, 'passive', [], 'oven', 200],
  ['Couper les légumes en morceaux.', 10, 'active'],
  ['Enfourner les légumes pour 30 minutes.', 30, 'passive', [1, 2], 'oven', 200],
  ['Préparer la sauce au yaourt.', 5, 'active'],
  ['Servir les légumes avec la sauce.', 5, 'active', [3, 4]],
]);

/** Une recette v1 : des textes seuls, sans structure. */
const PASTA_V1 = {
  recipeName: 'Pâtes au beurre',
  steps: ["Faire chauffer l'eau dans une casserole.", 'Cuire les pâtes 10 minutes.', 'Égoutter les pâtes et servir.'],
};

/** Une recette v2 dont la structure est invalide (les deux premières étapes s'attendent l'une l'autre). */
const PASTA_CYCLE = {
  ...PASTA_V1,
  stepDetails: [
    { minutes: 5, attention: 'active', after: [2], equipment: 'none', ovenTemperature: 0 },
    { minutes: 10, attention: 'passive', after: [1], equipment: 'none', ovenTemperature: 0 },
    { minutes: 2, attention: 'active', after: [], equipment: 'none', ovenTemperature: 0 },
  ],
  spices: [],
};

/** 123 caractères ; une coupe à 85-93 caractères sans regarder les mots tombe au milieu de « badigeonner ». */
const LONG_TEXT =
  "Frotter le poulet avec l'huile d'olive, le sel, le poivre et le thym, puis bien le badigeonner abondamment de beurre fondu.";

/** Deux étapes actives, la première au texte trop long pour un bloc. */
const LONG = recipeV2([
  [LONG_TEXT, 10, 'active'],
  ['Laver la salade et la laisser égoutter.', 5, 'active', [1]],
]);

/** Une session de cuisine (forme de cookingSessions.ts) et ses minuteurs qui tournent. */
function sessionOf(recipe, { done = [], startedAt = {} } = {}) {
  return {
    id: 'cook-test',
    recipe,
    source: {},
    stepsDone: [...done].sort((a, b) => a - b),
    stepStartedAt: Object.fromEntries(Object.entries(startedAt).map(([index, ms]) => [String(index), ms])),
    createdAt: at(18, 55),
  };
}

function runningTimer(recipe, stepIndex, startedAt, minutes) {
  return startTimer(
    {
      sessionId: 'cook-test',
      stepIndex,
      stepText: recipe.steps[stepIndex],
      recipeName: recipe.recipeName,
      durationMs: minutes * MIN,
    },
    startedAt,
  );
}

/** Les deux formes de la même entrée, tirées des mêmes faits. */
function inputOf(recipe, session, timers, now) {
  const count = recipe.steps.length;

  return {
    steps: readSteps(recipe),
    progress: {
      done: Array.from({ length: count }, (_, index) => session.stepsDone.includes(index)),
      startedAt: Object.fromEntries(Object.entries(session.stepStartedAt).map(([index, ms]) => [Number(index), ms])),
      timers: Object.fromEntries(
        timers.filter((timer) => timer.state === 'running').map((timer) => [timer.stepIndex, { endsAt: timer.endsAt }]),
      ),
    },
    now,
    recipe,
    session,
    timers,
  };
}

async function viewOf(recipe, { done = [], startedAt = {}, timers = [], now }) {
  const { timelineView } = await timelineModule();
  assert.equal(typeof timelineView, 'function', 'timelineView.ts doit exporter la fonction timelineView');

  return timelineView(inputOf(recipe, sessionOf(recipe, { done, startedAt }), timers, now));
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture de la vue, sans supposer les noms de propriétés que le contrat ne fixe pas.

/** Toutes les chaînes d'une valeur, à toute profondeur. */
function stringsIn(value, seen = new Set()) {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);

  return Object.values(value).flatMap((item) => stringsIn(item, seen));
}

/** Tous les nombres d'une valeur, à toute profondeur. */
function numbersIn(value, seen = new Set()) {
  if (typeof value === 'number') return [value];
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);

  return Object.values(value).flatMap((item) => numbersIn(item, seen));
}

/** Toutes les clés d'une valeur, à toute profondeur. */
function keysIn(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);

  return Object.entries(value).flatMap(([key, item]) => [key, ...keysIn(item, seen)]);
}

const flat = (text) => text.replace(/\s+/g, ' ').trim();
const normalized = (text) => flat(text).toLowerCase();
const core = (text) => normalized(text).replace(/[\s.!…]+$/, '');

/** Vrai quand une des chaînes montre ce texte (casse et point final ignorés). */
function mentions(value, text) {
  const wanted = core(text);

  return stringsIn(value).some((string) => normalized(string).includes(wanted));
}

const HEADINGS = ['commencez par', 'maintenant', 'en fond'];

/** La liste des blocs : le tableau de la vue dont un élément porte un titre de bloc. */
function blocksOf(view) {
  const lists = Object.entries(view ?? {}).filter(
    ([key, value]) =>
      key !== 'parallel' &&
      Array.isArray(value) &&
      value.some((item) => stringsIn(item).some((string) => HEADINGS.some((heading) => normalized(string).includes(heading)))),
  );
  assert.equal(
    lists.length,
    1,
    `timelineView doit rendre une liste de blocs titrés « Commencez par », « Maintenant » ou « En fond » (vue reçue : ${JSON.stringify(view)})`,
  );

  return lists[0][1];
}

/** Le bloc dont une chaîne porte ce titre, ou undefined. */
function blockTitled(view, heading) {
  return blocksOf(view).find((block) => stringsIn(block).some((string) => normalized(string).includes(heading)));
}

/** Vrai quand une des chaînes montre ce nombre de minutes, ou qu'un nombre vaut ce reste en ms. */
function showsRemaining(value, minutes) {
  return (
    stringsIn(value).some((string) => new RegExp(`(^|\\D)${minutes}(\\D|$)`).test(string)) ||
    numbersIn(value).includes(minutes * MIN)
  );
}

/** Vrai quand un élément de liste désigne l'étape : son indice, son texte, ou un objet portant l'un des deux. */
function refersTo(item, index, text) {
  if (typeof item === 'number') return item === index;
  if (typeof item === 'string') return core(item) === core(text);
  if (item === null || typeof item !== 'object') return false;

  return item.index === index || item.stepIndex === index || (typeof item.text === 'string' && core(item.text) === core(text));
}

/**
 * Vrai quand la chaîne montre le début de `text` coupé sur un mot : le texte affiché est un début du texte de
 * l'étape qui s'arrête avant une espace ou une ponctuation, jamais au milieu d'un mot.
 */
function cutOnWord(string, text) {
  const shown = normalized(string);
  const source = normalized(text);
  const from = shown.indexOf(source.slice(0, 15));
  if (from < 0) return false;

  let length = 0;
  while (from + length < shown.length && length < source.length && shown[from + length] === source[length]) {
    length += 1;
  }
  if (length < 15) return false;
  if (length === source.length) return true;

  return /[\s,;:.!?]/.test(source[length]) || /\s/.test(source[length - 1]);
}

/** Vrai quand la valeur demande l'enregistrement d'une heure de début (clé ou chaîne contenant « start »). */
function recordsStart(value) {
  return [...keysIn(value), ...stringsIn(value)].some((name) => /start/i.test(name));
}

/** L'étape telle que la frise la connaît : lue par readSteps, avec son indice et sa place planifiée. */
function stepFor(recipe, index, now = at(19, 0)) {
  const read = readSteps(recipe);
  const planned = planTimeline({ steps: read, progress: { done: read.steps.map(() => false) }, now }).steps.find(
    (step) => step.index === index,
  );

  return { ...planned, ...read.steps[index], index, stepIndex: index };
}

// ---------------------------------------------------------------------------------------------------------------
// Témoins positifs : chaque outil de lecture répond vrai sur ce que le dépôt produit déjà.

test('témoin : les outils de lecture reconnaissent ce que le code existant produit déjà', () => {
  const timer = runningTimer(ROAST, BAKE, at(19, 10), 30);
  const items = trayItems([timer], at(19, 13));

  assert.equal(mentions(items, 'Enfourner les légumes pour 30 minutes.'), true, 'mentions sur le libellé du bandeau');
  assert.equal(showsRemaining(items, 27), true, 'showsRemaining sur le reste du bandeau');
  assert.equal(showsRemaining([formatRemaining(27 * MIN)], 27), true, 'showsRemaining sur formatRemaining');
  assert.equal(showsRemaining({ remainingMs: timer.remainingMs }, 30), true, 'showsRemaining sur un reste en ms');

  const view = { blocks: items.map((item) => ({ title: 'En fond', ...item })), parallel: [] };
  assert.equal(blocksOf(view).length, 1, 'blocksOf sur une liste d\'éléments titrés');
  assert.ok(blockTitled(view, 'en fond'), 'blockTitled sur une liste d\'éléments titrés');

  const read = readSteps(ROAST);
  const plan = planTimeline({ steps: read, progress: { done: read.steps.map(() => false) }, now: at(19, 0) });
  assert.equal(refersTo(plan.steps[SAUCE], SAUCE, ROAST.steps[SAUCE]), true, 'refersTo sur une étape de planTimeline');
  assert.equal(refersTo(SAUCE, SAUCE, ROAST.steps[SAUCE]), true, 'refersTo sur un indice');
  assert.equal(refersTo(ROAST.steps[SAUCE], SAUCE, ROAST.steps[SAUCE]), true, 'refersTo sur un texte');

  assert.equal(cutOnWord(timerLabel(LONG_TEXT, 0), LONG_TEXT), true, 'cutOnWord sur le libellé coupé de timerRules');
  assert.equal(cutOnWord(`Maintenant : ${LONG_TEXT.slice(0, 30)}…`, LONG_TEXT), true, 'cutOnWord sur une coupe après un mot');
  assert.equal(cutOnWord(`${LONG_TEXT.slice(0, 33)}…`, LONG_TEXT), false, 'cutOnWord refuse une coupe au milieu d\'un mot');

  const button = timerButtonFor(stepFor(ROAST, BAKE));
  assert.equal(numbersIn(button).includes(30 * MIN), true, 'numbersIn sur le bouton minuteur de T06');
  assert.equal(numbersIn(timer).includes(30 * MIN), true, 'numbersIn sur un minuteur lancé');
  assert.equal(recordsStart(toggleStep(sessionOf(ROAST, { startedAt: { 1: at(19, 0) } }), 1)), true, 'recordsStart sur une session');
});

// ---------------------------------------------------------------------------------------------------------------
// Les blocs, l'heure de fin et les étapes en parallèle.

test('avant tout début, le premier bloc dit « Commencez par » et l\'étape à commencer, sans dépasser trois blocs', async () => {
  const view = await viewOf(ROAST, { now: at(19, 0) });

  const blocks = blocksOf(view);
  assert.ok(blocks.length <= 3, `au plus trois blocs, reçu ${blocks.length}`);

  const first = blockTitled(view, 'commencez par');
  assert.ok(first, 'un bloc « Commencez par » avant tout début');
  assert.ok(
    mentions(first, ROAST.steps[PREHEAT]) || mentions(first, ROAST.steps[CUT]),
    `le bloc « Commencez par » montre une étape qui commence à 19 h 00 (reçu ${JSON.stringify(first)})`,
  );
  for (const later of [BAKE, SAUCE, SERVE]) {
    assert.equal(mentions(first, ROAST.steps[later]), false, `« Commencez par » ne montre pas l'étape ${later + 1}, prévue plus tard`);
  }

  assert.equal(flat(view.endLabel), 'Fin vers 19 h 45');
  assert.deepEqual(view.parallel, [], 'aucune passive en cours : rien en parallèle');
  assert.equal(mentions(view, 'Ensuite'), true, 'une ligne « Ensuite » tant que d\'autres étapes suivent');
});

test('une étape active en cours : « Maintenant » la montre, « Commencez par » disparaît', async () => {
  const view = await viewOf(ROAST, {
    startedAt: { [PREHEAT]: at(19, 0), [CUT]: at(19, 0) },
    timers: [runningTimer(ROAST, PREHEAT, at(19, 0), 10)],
    now: at(19, 5),
  });

  assert.ok(blocksOf(view).length <= 3, 'au plus trois blocs');
  const now = blockTitled(view, 'maintenant');
  assert.ok(now, 'un bloc « Maintenant » une fois la cuisine commencée');
  assert.ok(mentions(now, ROAST.steps[CUT]), `« Maintenant » montre l'étape active en cours (reçu ${JSON.stringify(now)})`);
  assert.equal(blockTitled(view, 'commencez par'), undefined, '« Commencez par » ne sert qu\'avant tout début');

  const background = blockTitled(view, 'en fond');
  assert.ok(background, 'un bloc « En fond » pour la passive en cours');
  assert.ok(mentions(background, ROAST.steps[PREHEAT]), '« En fond » montre la passive en cours');
  assert.ok(showsRemaining(background, 5), `« En fond » montre les 5 minutes qui restent au minuteur (reçu ${JSON.stringify(background)})`);

  assert.equal(flat(view.endLabel), 'Fin vers 19 h 45');
});

test('une cuisson en fond : « En fond » montre son minuteur, « Maintenant » la prochaine active, parallel ce qui se fait pendant', async () => {
  const view = await viewOf(ROAST, {
    done: [PREHEAT, CUT],
    startedAt: { [PREHEAT]: at(19, 0), [CUT]: at(19, 0), [BAKE]: at(19, 10) },
    timers: [runningTimer(ROAST, BAKE, at(19, 10), 30)],
    now: at(19, 13),
  });

  assert.ok(blocksOf(view).length <= 3, 'au plus trois blocs');

  const background = blockTitled(view, 'en fond');
  assert.ok(background, 'un bloc « En fond » pendant la cuisson');
  assert.ok(mentions(background, ROAST.steps[BAKE]), '« En fond » montre la cuisson en cours');
  assert.ok(showsRemaining(background, 27), `« En fond » montre les 27 minutes qui restent (reçu ${JSON.stringify(background)})`);

  const now = blockTitled(view, 'maintenant');
  assert.ok(now, 'un bloc « Maintenant »');
  assert.ok(mentions(now, ROAST.steps[SAUCE]), `« Maintenant » montre la prochaine étape active (reçu ${JSON.stringify(now)})`);

  assert.equal(mentions(view, 'Ensuite'), true, 'une ligne « Ensuite » : le service suit');
  assert.equal(flat(view.endLabel), 'Fin vers 19 h 45');

  assert.ok(Array.isArray(view.parallel), 'parallel est une liste');
  assert.ok(
    view.parallel.some((item) => refersTo(item, SAUCE, ROAST.steps[SAUCE])),
    `la sauce peut se faire pendant la cuisson (parallel reçu ${JSON.stringify(view.parallel)})`,
  );
  assert.equal(
    view.parallel.some((item) => refersTo(item, SERVE, ROAST.steps[SERVE])),
    false,
    'le service attend la fin de la cuisson : il n\'est pas en parallèle',
  );
});

test('un retard sur une étape active (l\'heure avance sans coche) repousse l\'heure de fin', async () => {
  const started = {
    startedAt: { [PREHEAT]: at(19, 0), [CUT]: at(19, 0) },
    timers: [runningTimer(ROAST, PREHEAT, at(19, 0), 10)],
  };

  const onTime = await viewOf(ROAST, { ...started, now: at(19, 5) });
  assert.equal(flat(onTime.endLabel), 'Fin vers 19 h 45');

  // La découpe devait finir à 19 h 10 ; à 19 h 14 elle n'est pas cochée : elle est supposée finir à 19 h 15,
  // l'enfournement court de 19 h 15 à 19 h 45, le service finit à 19 h 50.
  const late = await viewOf(ROAST, { ...started, now: at(19, 14) });
  assert.equal(flat(late.endLabel), 'Fin vers 19 h 50');
});

// ---------------------------------------------------------------------------------------------------------------
// Commencer une étape, fin d'un minuteur.

test('commencer une étape passive à durée demande son minuteur, de la durée du bouton de T06', async () => {
  const { actionsForStart } = await timelineModule();
  assert.equal(typeof actionsForStart, 'function', 'timelineView.ts doit exporter la fonction actionsForStart');

  const bake = stepFor(ROAST, BAKE);
  const button = timerButtonFor(bake);
  assert.ok(button, 'l\'exemple a une durée : le mode cuisine lui montre un bouton minuteur');

  const actions = actionsForStart(bake);
  assert.ok(
    numbersIn(actions).includes(button.durationMs),
    `commencer la cuisson lance un minuteur de ${button.durationMs} ms, comme le bouton (reçu ${JSON.stringify(actions)})`,
  );
});

test('commencer une étape active enregistre son heure de début, sans lancer de minuteur', async () => {
  const { actionsForStart } = await timelineModule();
  assert.equal(typeof actionsForStart, 'function', 'timelineView.ts doit exporter la fonction actionsForStart');

  const cut = stepFor(ROAST, CUT);
  const actions = actionsForStart(cut);
  assert.ok(recordsStart(actions), `commencer la découpe enregistre son heure de début (reçu ${JSON.stringify(actions)})`);
  assert.equal(
    numbersIn(actions).includes(timerButtonFor(cut).durationMs),
    false,
    `une étape active ne lance pas de minuteur (reçu ${JSON.stringify(actions)})`,
  );
});

test('la fin du minuteur coche l\'étape passive : la frise la marque faite et passe à la suite', async () => {
  const { applyTimerDone } = await timelineModule();
  assert.equal(typeof applyTimerDone, 'function', 'timelineView.ts doit exporter la fonction applyTimerDone');

  const startedAt = { [PREHEAT]: at(19, 0), [CUT]: at(19, 0), [BAKE]: at(19, 10), [SAUCE]: at(19, 35) };
  const session = sessionOf(ROAST, { done: [PREHEAT, CUT, SAUCE], startedAt });
  const timer = { ...runningTimer(ROAST, BAKE, at(19, 10), 30), state: 'done', firedAt: at(19, 40) };

  const after = applyTimerDone(session, timer);
  assert.deepEqual(
    [...after.stepsDone].sort((a, b) => a - b),
    [PREHEAT, CUT, BAKE, SAUCE],
    'la cuisson est cochée, les autres coches restent',
  );

  const now = at(19, 40);
  const input = inputOf(ROAST, after, [], now);
  const plan = planTimeline({ steps: input.steps, progress: input.progress, now });
  assert.equal(plan.steps.find((step) => step.index === BAKE).status, 'done', 'la frise recalculée marque la cuisson faite');

  const view = await viewOf(ROAST, { done: after.stepsDone, startedAt, now });
  const current = blockTitled(view, 'maintenant');
  assert.ok(current, 'un bloc « Maintenant » après la cuisson');
  assert.ok(mentions(current, ROAST.steps[SERVE]), `la frise avance au service (reçu ${JSON.stringify(current)})`);
  assert.equal(mentions(blocksOf(view), ROAST.steps[BAKE]), false, 'la cuisson finie n\'est plus dans les blocs');

  assert.deepEqual(
    [...applyTimerDone(after, timer).stepsDone].sort((a, b) => a - b),
    [PREHEAT, CUT, BAKE, SAUCE],
    'une fin de minuteur reçue deux fois ne décoche pas l\'étape',
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Recette sans structure.

for (const [label, recipe] of [
  ['sans structure (v1)', PASTA_V1],
  ['à structure invalide', PASTA_CYCLE],
]) {
  test(`recette ${label} : la frise le dit, dit comment obtenir la structure, suit l'ordre écrit, sans réseau`, async () => {
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (...args) => {
      calls.push(args);
      throw new Error('aucun appel réseau attendu');
    };

    try {
      const start = await viewOf(recipe, { now: at(19, 0) });
      assert.equal(typeof start.notice, 'string', 'notice est un texte');
      assert.ok(flat(start.notice).startsWith(NOTICE), `notice commence par la phrase du contrat (reçu ${JSON.stringify(start.notice)})`);
      const means = flat(start.notice).slice(NOTICE.length);
      assert.ok(means.includes('Modifier avec un assistant'), `notice dit d'utiliser « Modifier avec un assistant » (reçu ${JSON.stringify(start.notice)})`);
      assert.match(means, /réimport/i, 'notice dit de réimporter la recette ensuite');

      const first = blockTitled(start, 'commencez par');
      assert.ok(first, 'un bloc « Commencez par »');
      assert.ok(mentions(first, recipe.steps[0]), 'on commence par la première étape écrite');

      const next = await viewOf(recipe, { done: [0], startedAt: { 0: at(19, 0) }, now: at(19, 3) });
      const current = blockTitled(next, 'maintenant');
      assert.ok(current, 'un bloc « Maintenant » une fois la première étape faite');
      assert.ok(mentions(current, recipe.steps[1]), 'puis la deuxième étape écrite');
    } finally {
      globalThis.fetch = realFetch;
    }

    assert.equal(calls.length, 0, 'aucun appel réseau');
  });
}

test('une recette structurée n\'a pas d\'avertissement', async () => {
  const view = await viewOf(ROAST, { now: at(19, 0) });
  assert.ok(!view.notice, `pas de notice pour une recette structurée (reçu ${JSON.stringify(view.notice)})`);
});

// ---------------------------------------------------------------------------------------------------------------
// Rafraîchissement et longueur des textes.

test('TIMELINE_REFRESH_MS vaut 30 secondes', async () => {
  const { TIMELINE_REFRESH_MS } = await timelineModule();
  assert.equal(TIMELINE_REFRESH_MS, 30_000);
});

test('chaque texte de bloc tient en 90 caractères, le texte d\'étape coupé sur un mot', async () => {
  const views = [
    ['avant le début', await viewOf(LONG, { now: at(19, 0) }), 'commencez par'],
    ['pendant l\'étape', await viewOf(LONG, { startedAt: { 0: at(19, 0) }, now: at(19, 4) }), 'maintenant'],
  ];

  for (const [moment, view, heading] of views) {
    const block = blockTitled(view, heading);
    assert.ok(block, `un bloc « ${heading} » ${moment}`);
    const shown = stringsIn(block).filter((string) => cutOnWord(string, LONG_TEXT));
    assert.ok(shown.length > 0, `${moment} : le bloc montre le début de l'étape coupé sur un mot (reçu ${JSON.stringify(block)})`);
  }

  const scenarios = [
    ...views.map(([, view]) => view),
    await viewOf(ROAST, { now: at(19, 0) }),
    await viewOf(ROAST, {
      done: [PREHEAT, CUT],
      startedAt: { [PREHEAT]: at(19, 0), [CUT]: at(19, 0), [BAKE]: at(19, 10) },
      timers: [runningTimer(ROAST, BAKE, at(19, 10), 30)],
      now: at(19, 13),
    }),
  ];
  for (const view of scenarios) {
    for (const string of stringsIn(blocksOf(view))) {
      assert.ok(flat(string).length <= 90, `texte de bloc de ${flat(string).length} caractères : « ${string} »`);
    }
  }
});
