import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readSteps } from '../recipes/recipeSteps.ts';
import { pauseTimer, settleTimers, startTimer } from '../timers/timerRules.ts';
import { gestureOf, ownTimers, planBars, stove, withPrerequisites } from './stove.ts';

const MIN = 60_000;
const NOW = 1_800_000_000_000;
const detail = (minutes, attention, after = []) => ({ minutes, attention, after, equipment: 'none', ovenTemperature: 0 });

const recipe = {
  recipeName: 'Pâtes aux épinards',
  steps: ['Faites bouillir l’eau.', 'Cuisez les pâtes.', 'Faites tomber les épinards.', 'Mélangez et servez.'],
  stepDetails: [detail(8, 'passive'), detail(10, 'passive', [1]), detail(3, 'active'), detail(1, 'active', [2, 3])],
};
const [WATER, PASTA, SPINACH, SERVE] = [0, 1, 2, 3];
const read = readSteps(recipe);

const session = (over = {}) => ({ id: 's', stepsDone: [], stepStartedAt: {}, createdAt: NOW, ...over });
const timerOn = (stepIndex, minutes, at = NOW) =>
  startTimer({ sessionId: 's', stepIndex, stepText: recipe.steps[stepIndex], recipeName: 'Pâtes', durationMs: minutes * MIN }, at);
const look = (state, timers = [], now = NOW, steps = read) => stove({ read: steps, session: state, timers, now }).focus;

test('before anything, the first step', () => {
  assert.deepEqual(look(session()), { kind: 'step', index: WATER, lead: 'Pour commencer', also: null });
});

test('while something cooks alone, what can be done meanwhile', () => {
  const state = session({ stepsDone: [WATER], stepStartedAt: { [PASTA]: NOW, [SPINACH]: NOW } });
  assert.deepEqual(look(state, [timerOn(PASTA, 10)]), { kind: 'step', index: SPINACH, lead: 'Pendant ce temps', also: null });
  assert.equal(look(state, [pauseTimer(timerOn(PASTA, 10), NOW)]).lead, 'En attendant');
});

test('what cooks alone and is due is offered next to the step at hand', () => {
  const state = session({ stepsDone: [WATER], stepStartedAt: { [SPINACH]: NOW } });
  assert.deepEqual(look(state), { kind: 'step', index: SPINACH, lead: 'Maintenant', also: PASTA });
});

test('nothing to do yet: the table, and what comes next with its time', () => {
  const state = session({ stepsDone: [WATER, SPINACH], stepStartedAt: { [PASTA]: NOW } });
  assert.deepEqual(look(state, [timerOn(PASTA, 10)]), { kind: 'wait', cooking: PASTA, next: { index: SERVE, at: NOW + 10 * MIN }, ready: null });
});

test('what waits for nothing can be done early, never what needs the oven that is still heating', () => {
  const roast = readSteps({
    steps: ['Préchauffez le four.', 'Enfournez 30 minutes.', 'Préparez la sauce.', 'Servez.'],
    stepDetails: [detail(10, 'passive'), detail(30, 'passive', [1]), detail(3, 'active'), detail(1, 'active', [2, 3])],
  });
  const heating = { ...timerOn(0, 10), stepIndex: 0 };
  const focus = look(session({ stepStartedAt: { 0: NOW } }), [heating], NOW, roast);
  assert.deepEqual([focus.kind, focus.next.index, focus.ready], ['wait', 1, 2]);
});

test('what comes within minutes is shown at once: nobody lays the table for two of them', () => {
  const short = readSteps({ steps: recipe.steps, stepDetails: [detail(8, 'passive'), detail(3, 'passive', [1]), detail(1, 'active'), detail(1, 'active', [2, 3])] });
  const focus = look(session({ stepsDone: [WATER], stepStartedAt: { [PASTA]: NOW } }), [timerOn(PASTA, 3)], NOW, short);
  assert.deepEqual([focus.kind, focus.index], ['step', SPINACH]);
});

test('a pause moves the end of the meal away', () => {
  const state = session({ stepsDone: [WATER, SPINACH], stepStartedAt: { [PASTA]: NOW } });
  const paused = pauseTimer(timerOn(PASTA, 10), NOW + 2 * MIN);
  const end = (now) => stove({ read, session: state, timers: [paused], now }).endAt;
  assert.equal(end(NOW + 7 * MIN) - end(NOW + 2 * MIN), 5 * MIN);
});

test('a timer that rings goes first, with the step that was waiting for it', () => {
  const rung = settleTimers([timerOn(PASTA, 10)], NOW + 10 * MIN);
  const at = NOW + 10 * MIN;
  const ready = look(session({ stepsDone: [WATER, PASTA, SPINACH] }), rung, at);
  assert.equal(ready.kind, 'rung');
  assert.equal(ready.index, SERVE);
  // The spinach is not done: serving is not possible yet, only the news is given.
  assert.equal(look(session({ stepsDone: [WATER, PASTA] }), rung, at).index, null);
});

test('a timer on a step one stands over calls for that step', () => {
  const rung = settleTimers([timerOn(SPINACH, 3)], NOW + 3 * MIN);
  assert.equal(look(session({ stepStartedAt: { [SPINACH]: NOW } }), rung, NOW + 3 * MIN).index, SPINACH);
});

test('cooked long enough with no timer left: the cook decides', () => {
  const state = session({ stepsDone: [WATER, SPINACH, SERVE], stepStartedAt: { [PASTA]: NOW } });
  assert.deepEqual(look(state, [], NOW + 20 * MIN), { kind: 'step', index: PASTA, lead: 'Maintenant', also: null });
});

test('everything done: over, and so is a recipe without steps', () => {
  assert.equal(look(session({ stepsDone: [0, 1, 2, 3] })).kind, 'over');
  assert.equal(look(session(), [], NOW, readSteps({ steps: [] })).kind, 'over');
});

test('without a structure, the written order, one step after the other', () => {
  const plain = readSteps({ steps: recipe.steps });
  assert.equal(look(session(), [], NOW, plain).index, 0);
  assert.equal(look(session({ stepsDone: [0, 1] }), [], NOW, plain).index, 2);
});

test('the timers of the last time are not of this meal', () => {
  const old = settleTimers([timerOn(PASTA, 10, NOW - 60 * MIN)], NOW);
  assert.deepEqual(ownTimers(old, session()), []);
  assert.equal(look(session(), old).kind, 'step');
  assert.equal(ownTimers([{ ...timerOn(PASTA, 10), sessionId: 'other' }], session()).length, 0);
});

test('a step done brings along what it needed', () => {
  assert.deepEqual(withPrerequisites(read, SERVE, []), [0, 1, 2, 3]);
  assert.deepEqual(withPrerequisites(read, SPINACH, [WATER]), [0, 2]);
});

test('the plan keeps every bar inside, even for one minute', () => {
  const state = session({ stepsDone: [WATER], stepStartedAt: { [WATER]: NOW - 8 * MIN, [PASTA]: NOW, [SPINACH]: NOW } });
  const { timeline } = stove({ read, session: state, timers: [timerOn(PASTA, 10)], now: NOW });
  const { bars, nowAt } = planBars(timeline, NOW, SPINACH);
  assert.deepEqual(bars.map(({ look: seen, label }) => [seen, label]), [['done', 'faite'], ['alone', '10 min'], ['yours', 'à vous'], ['later', null]]);
  for (const { from, to } of bars) assert.ok(from >= 0 && to <= 1.0001 && to > from);
  assert.ok(nowAt > 0 && nowAt < 1);
});

test('a step is named by its gesture', () => {
  assert.equal(gestureOf('Préchauffez le four à 200°C.'), 'Préchauffez');
  assert.equal(gestureOf('Dans une poêle, faites revenir les oignons.'), 'Faites');
  assert.equal(gestureOf(''), '');
});
