import assert from 'node:assert/strict';
import { test } from 'node:test';

import { typeset } from './typeset.ts';

const shown = (text) => typeset(text).replaceAll('\u00a0', '_');

test('a sign never starts a line', () => {
  assert.equal(shown('Jeter crème fraîche ?'), 'Jeter crème fraîche_?');
  assert.equal(shown('Blanc de poulet : sous quelle forme ?'), 'Blanc de poulet_: sous quelle forme_?');
  assert.equal(shown('Pas de « tom » ici'), 'Pas de «_tom_» ici');
});

test('a number stays with its unit, and only with a unit', () => {
  assert.equal(shown('Encore environ 2,5 kg de riz'), 'Encore environ 2,5_kg de riz');
  assert.equal(shown('Il en restera 15 cl.'), 'Il en restera 15_cl.');
  assert.equal(shown('Lait, 2 × 1 L'), 'Lait, 2_×_1_L');
  assert.equal(shown('4 gousses, 3 lardons'), '4 gousses, 3 lardons');
});
