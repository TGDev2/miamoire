import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isPast } from './cookingProgress.ts';

const HOUR = 3_600_000;

const session = (over = {}) => ({ createdAt: 0, stepsDone: [0], stepStartedAt: {}, recipe: { steps: ['a', 'b'] }, ...over });

test('the same dish another day starts again from the beginning', () => {
  assert.equal(isPast(session(), 5 * HOUR), false);
  assert.equal(isPast(session(), 24 * HOUR), true);
});

test('a dish all made and never eaten is forgotten the same day', () => {
  const made = session({ stepsDone: [0, 1], stepStartedAt: { 1: 2 * HOUR } });
  assert.equal(isPast(made, 4 * HOUR), false);
  assert.equal(isPast(made, 6 * HOUR), true);
  // Eaten: it stays, so that nobody takes the foods out twice.
  assert.equal(isPast({ ...made, eatenAt: 3 * HOUR }, 6 * HOUR), false);
});
