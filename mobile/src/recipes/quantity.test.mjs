import assert from 'node:assert/strict';
import { test } from 'node:test';

import { frenchNumber, quantityText } from './quantity.ts';

test('a quantity reads as it is said in a kitchen', () => {
  assert.equal(quantityText(300, 'g'), '300 g');
  assert.equal(quantityText(1250, 'g'), '1,25 kg');
  assert.equal(quantityText(2.5, 'g'), '2,5 g');
  assert.equal(quantityText(200, 'ml'), '20 cl');
  assert.equal(quantityText(15, 'ml'), '15 ml');
  assert.equal(quantityText(1500, 'ml'), '1,5 l');
  assert.equal(quantityText(150, 'cl'), '1,5 l');
  assert.equal(quantityText(0.75, 'l'), '75 cl');
  assert.equal(quantityText(0.07, 'l'), '7 cl');
  assert.equal(quantityText(0.6, 'kg'), '600 g');
  assert.equal(quantityText(1.2, 'kg'), '1,2 kg');
  assert.equal(frenchNumber(0.6), '0,6');
});

test('a piece has no unit to print', () => {
  assert.equal(quantityText(4, 'piece'), '4');
  assert.equal(quantityText(0.5, 'piece'), '0,5');
  assert.equal(quantityText(1, 'portion'), '1 portion');
  assert.equal(quantityText(2, 'portion'), '2 portions');
});
