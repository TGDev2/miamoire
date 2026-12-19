import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { readSteps } from '../recipes/recipeSteps.ts';

// Le module est chargé à la demande : tant qu'il manque, chaque test échoue en nommant schedule.ts.
const schedule = () => import('./schedule.ts');

/*
 * Entrée de planTimeline({ steps, progress, now }) telle que ces tests la passent :
 * - steps : la sortie de readSteps(recipe), telle quelle ({ structured, reason, steps }) ;
 * - progress.done : un booléen par étape (étape cochée) ;
 * - progress.startedAt : { [indice de l'étape, base 0]: heure réelle de début en ms }, pour les étapes commencées ;
 * - progress.timers : { [indice de l'étape, base 0]: { endsAt } }, l'échéance en ms d'un minuteur qui court ;
 * - now : l'heure actuelle en ms.
 * Toutes les valeurs attendues sont écrites en minutes depuis NOW et calculées à la main.
 */

const MIN = 60_000;
/** 19 décembre 2026, 19 h 00 (UTC) : une heure fixe, pour que tout soit reproductible. */
const NOW = Date.UTC(2026, 11, 19, 19, 0);
const STATUSES = ['done', 'running', 'planned'];

/**
 * Une recette v2 servie : `steps` en textes et `stepDetails` alignées. Chaque ligne :
 * [texte, minutes, attention, after (numéros base 1), équipement, température du four].
 */
function recipe(rows) {
  return {
    steps: rows.map(([text]) => text),
    stepDetails: rows.map(([, minutes, attention, after = [], equipment = 'none', ovenTemperature = 0]) => ({
      minutes,
      attention,
      after,
      equipment,
      ovenTemperature,
    })),
  };
}

/** Les étapes lues d'une recette dont la structure doit être valide (sinon l'erreur vient de l'exemple, pas du planning). */
function structured(source) {
  const read = readSteps(source);
  assert.equal(read.structured, true, `l'exemple de recette du test doit avoir une structure valide (reason: ${read.reason})`);

  return read;
}

function progressFor(count, { done = [], startedAt = {}, timers = {} } = {}) {
  return { done: Array.from({ length: count }, (_, index) => done.includes(index)), startedAt, timers };
}

/**
 * La liste des étapes planifiées : le contrat ne nomme pas cette propriété ; c'est le tableau de `count` éléments qui
 * portent chacun `start` et `end`. Une étape est retrouvée par sa propriété `index` (ou `stepIndex`) si elle en a une,
 * sinon par sa position.
 */
function stepsOf(plan, count) {
  const list = Object.values(plan ?? {}).find(
    (value) =>
      Array.isArray(value) &&
      value.length === count &&
      value.every((item) => item !== null && typeof item === 'object' && 'start' in item && 'end' in item),
  );
  assert.ok(list, `planTimeline doit rendre une liste de ${count} étapes portant chacune start et end`);

  return Array.from({ length: count }, (_, index) => {
    const byIndex = list.find((item) => item.index === index || item.stepIndex === index);

    return byIndex ?? list[index];
  });
}

async function plan(read, progress = progressFor(read.steps.length), now = NOW) {
  const { planTimeline } = await schedule();
  const result = planTimeline({ steps: read, progress, now });

  return { result, steps: stepsOf(result, read.steps.length) };
}

/** En minutes depuis NOW. */
const at = (ms) => (ms - NOW) / MIN;

function overlap(a, b) {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start);
}

/** Les règles de SPEC §6 sur un planning entier : dépendances, un seul cuisinier, four, micro-ondes, mixeur. */
function assertConstraints(read, steps) {
  read.steps.forEach((step, index) => {
    for (const before of step.after) {
      assert.ok(
        steps[index].start >= steps[before].end,
        `l'étape ${index + 1} commence avant la fin de l'étape ${before + 1} dont elle dépend`,
      );
    }
  });

  for (let a = 0; a < read.steps.length; a++) {
    for (let b = a + 1; b < read.steps.length; b++) {
      const [x, y] = [read.steps[a], read.steps[b]];
      const shared = overlap(steps[a], steps[b]) > 0;
      if (!shared) {
        continue;
      }

      assert.ok(!(x.attention === 'active' && y.attention === 'active'), `étapes actives ${a + 1} et ${b + 1} en même temps`);
      assert.ok(
        !(x.equipment === 'oven' && y.equipment === 'oven' && x.ovenTemperature !== y.ovenTemperature),
        `étapes ${a + 1} et ${b + 1} au four à des températures différentes en même temps`,
      );
      for (const unique of ['microwave', 'blender']) {
        assert.ok(
          !(x.equipment === unique && y.equipment === unique),
          `étapes ${a + 1} et ${b + 1} se partagent le ${unique} en même temps`,
        );
      }
    }
  }
}

const pouletRoti = () => JSON.parse(readFileSync(new URL('./fixtures/poulet-roti.json', import.meta.url), 'utf8'));

/** 40 étapes : quatre plats de dix étapes, avec dépendances, four à trois températures, micro-ondes, mixeur et passives. */
function fortySteps() {
  const rows = [];
  [180, 200, 220, 200].forEach((temperature, dish) => {
    const o = dish * 10 + 1; // numéro (base 1) de la première étape du plat
    rows.push(
      [`Plat ${dish + 1} : préchauffer le four à ${temperature} °C.`, 10, 'passive', [], 'oven', temperature],
      [`Plat ${dish + 1} : couper les légumes.`, 5, 'active'],
      [`Plat ${dish + 1} : les faire revenir.`, 8, 'active', [o + 1]],
      [`Plat ${dish + 1} : enfourner.`, 30, 'passive', [o, o + 2], 'oven', temperature],
      [`Plat ${dish + 1} : préparer la sauce.`, 4, 'active'],
      [`Plat ${dish + 1} : la laisser mijoter.`, 15, 'passive', [o + 4]],
      [`Plat ${dish + 1} : réchauffer le bouillon.`, 3, 'active', [o + 5], 'microwave'],
      [`Plat ${dish + 1} : mixer la sauce.`, 6, 'passive', [o + 6], 'blender'],
      [`Plat ${dish + 1} : napper le plat.`, 2, 'active', [o + 3, o + 7]],
      [`Plat ${dish + 1} : laisser reposer.`, 5, 'passive', [o + 8]],
    );
  });

  return recipe(rows);
}

// --- Outillage : la lecture du résultat reconnaît la forme du contrat ---------------------------

test('outillage : stepsOf retrouve les étapes dans un résultat de la forme du contrat', () => {
  const item = (index) => ({ index, start: NOW, end: NOW + MIN, lane: 'cook', status: 'planned' });

  assert.equal(stepsOf({ mode: 'optimized', endAt: NOW, steps: [item(0), item(1)] }, 2)[1].index, 1);
  assert.equal(stepsOf({ endAt: NOW, mode: 'optimized', items: [item(1), item(0)] }, 2)[0].index, 0);
  assert.equal(stepsOf({ hints: ['x'], timeline: [{ start: 1, end: 2 }] }, 1)[0].end, 2);
});

// --- Forme et déterminisme ----------------------------------------------------------------------

test('planTimeline rend start, end, lane et status pour chaque étape, endAt et mode', async () => {
  const read = structured(pouletRoti());
  const { result, steps } = await plan(read);

  assert.equal(result.mode, 'optimized');
  assert.equal(typeof result.endAt, 'number');
  read.steps.forEach((step, index) => {
    const planned = steps[index];
    assert.ok(Number.isFinite(planned.start) && Number.isFinite(planned.end), `étape ${index + 1} : start et end en ms`);
    assert.ok(planned.end >= planned.start, `étape ${index + 1} : end avant start`);
    assert.equal(planned.lane, step.attention === 'active' ? 'cook' : 'background', `étape ${index + 1} : lane`);
    assert.ok(STATUSES.includes(planned.status), `étape ${index + 1} : status ${planned.status}`);
  });
  // La fin estimée est la fin de la dernière étape.
  assert.equal(result.endAt, Math.max(...steps.map((step) => step.end)));
});

test('planTimeline est déterministe : même entrée, même sortie', async () => {
  const { planTimeline } = await schedule();
  const read = structured(pouletRoti());
  const progress = progressFor(read.steps.length, {
    done: [0, 1],
    startedAt: { 0: NOW - 12 * MIN, 1: NOW - 11 * MIN, 2: NOW - MIN },
  });
  const input = { steps: read, progress, now: NOW };

  const first = planTimeline(structuredClone(input));
  const second = planTimeline(structuredClone(input));
  const third = planTimeline(input);

  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
});

// --- Exemples du propriétaire -------------------------------------------------------------------

test('un seul cuisinier : couper la viande et éplucher les pommes de terre ne se font pas en même temps', async () => {
  const read = structured(
    recipe([
      ['Couper la viande en morceaux.', 10, 'active'],
      ['Éplucher les pommes de terre.', 10, 'active'],
    ]),
  );
  const { result, steps } = await plan(read);

  // Sans dépendance, rien ne les ordonne ; un seul cuisinier : 10 + 10 = 20 min, l'une après l'autre.
  assert.ok(overlap(steps[0], steps[1]) <= 0, 'les deux étapes actives se chevauchent');
  assert.equal(at(result.endAt), 20);
});

test('deux cuissons passives indépendantes se font en même temps', async () => {
  const read = structured(
    recipe([
      ['Enfourner le gratin 40 minutes.', 40, 'passive', [], 'oven', 200],
      ['Laisser mijoter la sauce 25 minutes.', 25, 'passive'],
    ]),
  );
  const { result, steps } = await plan(read);

  // Bout à bout, ce serait 65 min ; en même temps, le four (40 min) fixe la fin, et le mijotage tient dedans.
  assert.ok(overlap(steps[0], steps[1]) >= 25 * MIN, `chevauchement de ${overlap(steps[0], steps[1]) / MIN} min`);
  assert.equal(at(result.endAt), 40);
});

test('les légumes se préparent pendant le préchauffage ou la cuisson au four', async () => {
  const read = structured(
    recipe([
      ['Préchauffer le four à 200 °C.', 10, 'passive', [], 'oven', 200],
      ['Enfourner le rôti 40 minutes.', 40, 'passive', [1], 'oven', 200],
      ['Préparer les légumes.', 15, 'active'],
    ]),
  );
  const { result, steps } = await plan(read);

  // Préchauffage 0 → 10, cuisson 10 → 50 ; les légumes (15 min) tiennent dans 0 → 50 : fin à 50 et non 65.
  assert.ok(steps[2].start >= steps[0].start, 'les légumes commencent avant le préchauffage');
  assert.ok(steps[2].end <= steps[1].end, 'les légumes finissent après la cuisson');
  assert.equal(at(result.endAt), 50);
});

// --- Contraintes : dépendances et équipements ---------------------------------------------------

test('une étape commence après la fin de toutes ses dépendances', async () => {
  const read = structured(
    recipe([
      ['Couper les oignons.', 10, 'active'],
      ['Laisser dégorger les aubergines 30 minutes.', 30, 'passive'],
      ['Faire cuire les oignons et les aubergines 20 minutes.', 20, 'passive', [1, 2]],
    ]),
  );
  const { result, steps } = await plan(read);

  // Sans dépendance, l'étape 3 (passive) commencerait à 0 ; elle attend la plus tardive : l'étape 2, finie à 30.
  assert.ok(steps[2].start >= steps[0].end, "l'étape 3 commence avant la fin de l'étape 1");
  assert.ok(steps[2].start >= steps[1].end, "l'étape 3 commence avant la fin de l'étape 2");
});

test('deux étapes au four à 180 °C et 220 °C ne se chevauchent pas', async () => {
  const read = structured(
    recipe([
      ['Cuire le gâteau 30 minutes à 180 °C.', 30, 'passive', [], 'oven', 180],
      ['Gratiner les légumes 20 minutes à 220 °C.', 20, 'passive', [], 'oven', 220],
    ]),
  );
  const { result, steps } = await plan(read);

  // Deux passives se chevaucheraient ; le four n'a qu'une température : 30 + 20 = 50 min au moins.
  assert.ok(overlap(steps[0], steps[1]) <= 0, 'le four sert à deux températures en même temps');
  assert.ok(at(result.endAt) >= 50);
});

test('deux étapes au four à la même température peuvent se chevaucher', async () => {
  const read = structured(
    recipe([
      ['Cuire le rôti 30 minutes à 200 °C.', 30, 'passive', [], 'oven', 200],
      ['Rôtir les légumes 20 minutes à 200 °C.', 20, 'passive', [], 'oven', 200],
    ]),
  );
  const { steps } = await plan(read);

  assert.ok(overlap(steps[0], steps[1]) > 0, 'le four à la même température n\'est pas partagé');
});

test('le micro-ondes ne sert qu\'à une étape à la fois', async () => {
  const read = structured(
    recipe([
      ['Faire fondre le chocolat 5 minutes au micro-ondes.', 5, 'passive', [], 'microwave'],
      ['Réchauffer le lait 3 minutes au micro-ondes.', 3, 'passive', [], 'microwave'],
    ]),
  );
  const { result, steps } = await plan(read);

  // Deux passives se chevaucheraient ; un seul micro-ondes : 5 + 3 = 8 min au moins.
  assert.ok(overlap(steps[0], steps[1]) <= 0, 'le micro-ondes sert à deux étapes en même temps');
  assert.ok(at(result.endAt) >= 8);
});

test('le mixeur ne sert qu\'à une étape à la fois', async () => {
  const read = structured(
    recipe([
      ['Mixer la soupe 4 minutes.', 4, 'passive', [], 'blender'],
      ['Mixer le smoothie 2 minutes.', 2, 'passive', [], 'blender'],
    ]),
  );
  const { result, steps } = await plan(read);

  // Deux passives se chevaucheraient ; un seul mixeur : 4 + 2 = 6 min au moins.
  assert.ok(overlap(steps[0], steps[1]) <= 0, 'le mixeur sert à deux étapes en même temps');
  assert.ok(at(result.endAt) >= 6);
});

test('la recette réaliste du poulet rôti respecte toutes les règles', async () => {
  const read = structured(pouletRoti());
  const { steps } = await plan(read);

  assertConstraints(read, steps);
});

// --- Synchronisation ----------------------------------------------------------------------------

test('synchronisation : le plat au four et l\'accompagnement finissent ensemble', async () => {
  const read = structured(
    recipe([
      ['Enfourner le gratin 40 minutes.', 40, 'passive', [], 'oven', 200],
      ['Couper les haricots verts.', 5, 'active'],
      ['Cuire les haricots 10 minutes à la vapeur.', 10, 'passive', [2]],
    ]),
  );
  const { result, steps } = await plan(read);

  // Au plus tôt, l'accompagnement finirait à 15 min et attendrait 25 min ; synchronisé, il finit à 40 avec le four.
  assert.ok(Math.abs(steps[0].end - steps[2].end) < MIN, `écart de ${Math.abs(steps[0].end - steps[2].end) / MIN} min`);
  assert.ok(steps[2].start >= steps[1].end, 'la cuisson des haricots commence avant qu\'ils soient coupés');
  assert.equal(at(result.endAt), 40);
});

// --- Retard et avance ---------------------------------------------------------------------------

const delayRecipe = () =>
  recipe([
    ['Couper la viande en morceaux.', 10, 'active'],
    ['Faire dorer la viande 5 minutes.', 5, 'active', [1]],
  ]);

test('retard : une étape active non cochée après son temps est supposée finir dans une minute', async () => {
  const read = structured(delayRecipe());
  const t0 = NOW;
  const started = { startedAt: { 0: t0 } };

  // À t0 : couper 0 → 10, dorer 10 → 15, fin à 15.
  const before = await plan(read, progressFor(2, started), t0);
  assert.equal(before.steps[0].end, t0 + 10 * MIN);
  assert.equal(before.result.endAt, t0 + 15 * MIN);

  // À t0 + 15, couper n'est pas coché : fin supposée à 16 (now + 1), dorer 16 → 21, fin à 21 : 6 min plus tard.
  const now = t0 + 15 * MIN;
  const late = await plan(read, progressFor(2, started), now);
  assert.equal(late.steps[0].end, now + MIN);
  assert.equal(late.steps[1].start, now + MIN);
  assert.equal(late.steps[1].start - before.steps[1].start, 6 * MIN);
  assert.equal(late.result.endAt - before.result.endAt, 6 * MIN);
  assert.equal(late.result.endAt, t0 + 21 * MIN);
});

test('avance : une étape cochée avant sa fin prévue libère aussitôt la suivante', async () => {
  const read = structured(delayRecipe());
  const t0 = NOW;

  // Couper commencé à t0, coché à t0 + 4 au lieu de t0 + 10 : dorer commence à t0 + 4 et finit à t0 + 9.
  const now = t0 + 4 * MIN;
  const { result, steps } = await plan(read, progressFor(2, { done: [0], startedAt: { 0: t0 } }), now);

  assert.equal(steps[0].status, 'done');
  assert.equal(steps[1].start, now);
  assert.equal(result.endAt, now + 5 * MIN);
});

// --- Étapes cochées et minuteurs en cours -------------------------------------------------------

test('une étape cochée est done et n\'est plus planifiée', async () => {
  const read = structured(
    recipe([
      ['Couper la viande en morceaux.', 10, 'active'],
      ['Éplucher les pommes de terre.', 10, 'active'],
    ]),
  );

  // Sans coche : 20 min. La viande cochée ne prend plus le cuisinier : éplucher 0 → 10, fin à 10.
  const { result, steps } = await plan(read, progressFor(2, { done: [0] }));

  assert.equal(steps[0].status, 'done');
  assert.equal(steps[1].start, NOW);
  assert.equal(at(result.endAt), 10);
});

test('une étape passive dont le minuteur court est running et finit à son échéance', async () => {
  const read = structured(
    recipe([
      ['Préchauffer le four à 200 °C.', 10, 'passive', [], 'oven', 200],
      ['Enfourner le poulet 30 minutes.', 30, 'passive', [1], 'oven', 200],
    ]),
  );

  // Enfourné il y a 10 min (fin prévue dans 20 min), mais le minuteur a été allongé : il sonne dans 25 min.
  const endsAt = NOW + 25 * MIN;
  const progress = progressFor(2, { done: [0], startedAt: { 0: NOW - 20 * MIN, 1: NOW - 10 * MIN }, timers: { 1: { endsAt } } });
  const { steps } = await plan(read, progress);

  assert.equal(steps[1].status, 'running');
  assert.equal(steps[1].end, endsAt);
});

// --- Recette sans structure ---------------------------------------------------------------------

const PUREE_TEXTS = [
  'Éplucher les pommes de terre et les couper en dés.',
  'Les cuire 20 min dans l\'eau bouillante.',
  'Laisser tiédir 5 minutes.',
  'Écraser en purée avec le beurre.',
];

/** Bout à bout, dans l'ordre écrit : 2 (sans durée) + 20 + 5 + 2 (sans durée). */
function assertSequentialPuree(result, steps) {
  assert.equal(result.mode, 'sequential');
  assert.deepEqual(
    steps.map((step) => [at(step.start), at(step.end)]),
    [
      [0, 2],
      [2, 22],
      [22, 27],
      [27, 29],
    ],
  );
  assert.equal(at(result.endAt), 29);
}

test('recette sans structure : étapes bout à bout dans l\'ordre écrit, durées lues dans le texte', async () => {
  const read = readSteps({ steps: PUREE_TEXTS });
  assert.equal(read.reason, 'none');
  const { result, steps } = await plan(read);

  assert.equal(result.reason, 'none');
  assertSequentialPuree(result, steps);
});

test('structure invalide : la frise ne met aucune étape en parallèle', async () => {
  // Une structure qui rendrait tout parallèle (passives sans dépendance), mais avec un cycle : elle est abandonnée.
  const source = recipe(PUREE_TEXTS.map((text, index) => [text, 1, 'passive', index === 0 ? [2] : index === 1 ? [1] : []]));
  const read = readSteps(source);
  assert.equal(read.reason, 'invalid');
  const { result, steps } = await plan(read);

  assert.equal(result.reason, 'invalid');
  assertSequentialPuree(result, steps);
});

// --- Performance --------------------------------------------------------------------------------

test('une recette de 40 étapes est planifiée en moins d\'une seconde, sans enfreindre les règles', async () => {
  const { planTimeline } = await schedule();
  const read = structured(fortySteps());
  assert.equal(read.steps.length, 40);

  const begin = performance.now();
  const result = planTimeline({ steps: read, progress: progressFor(40), now: NOW });
  const elapsed = performance.now() - begin;

  assert.ok(elapsed < 1000, `planifié en ${Math.round(elapsed)} ms`);
  assertConstraints(read, stepsOf(result, 40));
});
