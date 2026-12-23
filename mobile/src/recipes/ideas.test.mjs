import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ideasReadyText } from './ideas.ts';

test('the announcement counts the recipes that passed the checks', () => {
  assert.equal(ideasReadyText(3), 'Vos trois plats sont prêts');
  assert.equal(ideasReadyText(2), 'Vos deux plats sont prêts');
  assert.equal(ideasReadyText(1), 'Votre plat est prêt');
  assert.equal(ideasReadyText(5), 'Vos 5 plats sont prêts');
});

test('nothing is announced when every recipe was set aside', () => {
  assert.equal(ideasReadyText(0), null);
});
