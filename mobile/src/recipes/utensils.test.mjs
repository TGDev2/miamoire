import assert from 'node:assert/strict';
import { test } from 'node:test';

import { utensilsText } from './utensils.ts';

test('only what is worth taking out is named, three at most', () => {
  assert.equal(utensilsText(['couteau', 'planche à découper', 'cocotte', 'Passoire', 'cuillère en bois']), 'Cocotte, Passoire');
  assert.equal(utensilsText(['poêle', 'casserole', 'four', 'mixeur']), 'Poêle, casserole, four');
  assert.equal(utensilsText(['Four à 200°C', 'plaque']), 'Four, plaque');
  assert.equal(utensilsText(['Économe', 'saladier']), '');
  assert.equal(utensilsText(undefined), '');
});
