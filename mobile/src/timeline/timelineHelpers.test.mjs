import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyTimerDone, fitText, progressFor, recordStart } from './timelineView.ts';

const recipe = {
  recipeName: 'Riz',
  steps: ['Rincer le riz.', 'Cuire le riz 12 minutes à couvert.'],
  stepDetails: [
    { minutes: 2, attention: 'active', after: [], equipment: 'none', ovenTemperature: 0 },
    { minutes: 12, attention: 'passive', after: [1], equipment: 'none', ovenTemperature: 0 },
  ],
};

const session = { id: 'cook-a', recipe, source: {}, stepsDone: [], stepStartedAt: {}, createdAt: 0 };
const doneTimer = (stepIndex, sessionId = 'cook-a') => ({ id: `t-${stepIndex}`, sessionId, stepIndex, state: 'done' });

test('recordStart note l\'heure de début une fois, sans jamais la remplacer', () => {
  const first = recordStart(session, 1, 1000);
  assert.deepEqual(first.stepStartedAt, { 1: 1000 });
  assert.equal(recordStart(first, 1, 5000), first, 'un second appui garde la vraie heure de début');
  assert.deepEqual(session.stepStartedAt, {}, 'la session reçue n\'est pas modifiée');
});

test('applyTimerDone ne coche ni une étape active, ni l\'étape d\'une autre session, ni un minuteur qui tourne', () => {
  assert.equal(applyTimerDone(session, doneTimer(0)), session, 'étape active : le cuisinier la coche lui-même');
  assert.equal(applyTimerDone(session, doneTimer(1, 'cook-b')), session, 'autre session');
  assert.equal(applyTimerDone(session, { ...doneTimer(1), state: 'running' }), session, 'minuteur pas fini');
  assert.deepEqual(applyTimerDone(session, doneTimer(1)).stepsDone, [1]);
});

test('fitText coupe sur un mot, sans ponctuation pendante, en 90 caractères au plus', () => {
  assert.equal(fitText('Court.'), 'Court.');
  const cut = fitText(`${'mot '.repeat(20)}fin, suite et encore des mots`);
  assert.ok(cut.length <= 90, cut);
  assert.match(cut, /\S…$/);
  assert.doesNotMatch(cut, /[,;:]…$/);
});

test('progressFor lit la session et seulement ses minuteurs qui tournent', () => {
  const progress = progressFor({ ...session, stepsDone: [0], stepStartedAt: { 0: 10, 1: 20 } }, 2, [
    { sessionId: 'cook-a', stepIndex: 1, state: 'running', endsAt: 99 },
    { sessionId: 'cook-b', stepIndex: 0, state: 'running', endsAt: 50 },
    { sessionId: 'cook-a', stepIndex: 0, state: 'done', endsAt: 40 },
  ]);
  assert.deepEqual(progress, { done: [true, false], startedAt: { 0: 10, 1: 20 }, timers: { 1: { endsAt: 99 } } });
});
