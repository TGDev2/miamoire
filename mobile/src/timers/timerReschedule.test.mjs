import assert from 'node:assert/strict';
import { test } from 'node:test';

/*
 * Après un arrêt forcé, Android supprime les alarmes de l'application : un minuteur en cours n'a plus
 * de notification. Il est enregistré avec son échéance ; à la réouverture, l'application doit savoir
 * lesquels reprogrammer.
 */

const rules = () => import('./timerRules.ts');

const T0 = Date.UTC(2099, 0, 1, 12, 0, 0);
const MINUTE = 60_000;

function start(timerRules, stepIndex, durationMs, now = T0) {
  return timerRules.startTimer(
    { sessionId: 'session-1', stepIndex, stepText: `Étape ${stepIndex}`, recipeName: 'Soupe', durationMs },
    now,
  );
}

test('timersToReschedule garde les minuteurs en cours dont l’échéance est à venir', async () => {
  const timerRules = await rules();
  const soon = start(timerRules, 0, 10 * MINUTE);
  const later = start(timerRules, 1, 60 * MINUTE, T0 + 1000);

  assert.deepEqual(timerRules.timersToReschedule([soon, later], T0 + 5 * MINUTE), [soon, later]);
});

test('timersToReschedule écarte les minuteurs en pause, terminés ou dont l’échéance est passée', async () => {
  const timerRules = await rules();
  const running = start(timerRules, 0, 60 * MINUTE);
  const paused = timerRules.pauseTimer(start(timerRules, 1, 60 * MINUTE), T0 + MINUTE);
  const [done] = timerRules.settleTimers([start(timerRules, 2, MINUTE)], T0 + 2 * MINUTE);
  const overdue = start(timerRules, 3, 5 * MINUTE);

  assert.deepEqual(timerRules.timersToReschedule([running, paused, done, overdue], T0 + 10 * MINUTE), [running]);
});
