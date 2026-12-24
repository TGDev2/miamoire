import assert from 'node:assert/strict';
import { test } from 'node:test';

import { amountsOf, parseQuantity, shortagesIn, usedLines } from './usedFoods.ts';

const proposal = [
  { key: 'creme', label: 'Crème', quantity: 0.25, unit: 'l' },
  { key: 'oeufs', label: 'Œufs', quantity: 3, unit: 'piece' },
];

test('the amounts of the recipe go back as they came', () => {
  assert.deepEqual(amountsOf(proposal), { creme: '0,25', oeufs: '3' });
  assert.deepEqual(usedLines(proposal, amountsOf(proposal)), proposal);
});

test('what was not used stays in the cupboards', () => {
  assert.deepEqual(usedLines(proposal, { creme: '0,18', oeufs: '' }), [{ ...proposal[0], quantity: 0.18 }]);
  assert.deepEqual(usedLines(proposal, { creme: '0', oeufs: 'deux' }), []);
});

test('an amount that cannot be read is said, never guessed', () => {
  assert.equal(parseQuantity('1.5'), 1.5);
  assert.equal(parseQuantity(' '), 0);
  assert.equal(parseQuantity('-1'), null);
  assert.equal(parseQuantity('beaucoup'), null);
});

test('the refusal says what is left', () => {
  const left = { key: 'creme', label: 'Crème', requested: 0.25, available: 0.1, unit: 'l' };
  assert.deepEqual(shortagesIn({ error: 'Le stock a changé', proposal: [left, null, { label: 'x' }] }), [left]);
  assert.deepEqual(shortagesIn(null), []);
});
