import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askOf, basketTitle, lineAmount, lineDetail, questionOf } from './basketText.ts';

const NOW = new Date(2026, 11, 24, 12);
const resolution = (over = {}) => ({
  decision: 'none',
  estimatedExpirationDate: '2027-01-13',
  provenance: { package: 'catalog', storage: 'default' },
  ...over,
});
const line = (over = {}) => ({
  id: '1',
  name: 'Lait demi-écrémé',
  unit: 'l',
  quantityPerPackage: '1',
  numberOfPackages: 1,
  storageLocation: 'fridge',
  expirationDate: null,
  estimateExpiration: false,
  batches: null,
  touched: [],
  decided: false,
  resolution: resolution(),
  ...over,
});

test('a line asks one thing at a time', () => {
  assert.equal(askOf(line({ resolution: null })), 'wait');
  assert.equal(askOf(line({ name: ' ' })), 'name');
  assert.equal(askOf(line({ quantityPerPackage: '', resolution: resolution({ decision: 'fridge_or_freezer' }) })), 'place');
  assert.equal(askOf(line({ quantityPerPackage: '', decided: true, resolution: resolution({ decision: 'fridge_or_freezer' }) })), 'quantity');
  assert.equal(askOf(line({ resolution: resolution({ decision: 'unit_mismatch' }) })), 'unit');
  assert.equal(askOf(line()), null);
});

test('the question names the food, and says when it could not be checked', () => {
  assert.equal(questionOf(line({ name: 'Saumon 400 g', resolution: resolution({ decision: 'fridge_or_freezer' }) }), false), 'Saumon, frigo ou congélateur ?');
  assert.equal(questionOf(line({ resolution: null }), true), "Je regarde ce que c'est");
  assert.equal(questionOf(line({ resolution: null }), false), "Je n'ai pas pu vérifier celui-là");
});

test('the title counts what is left to answer', () => {
  assert.equal(basketTitle(0), 'Tout est prêt à ranger');
  assert.equal(basketTitle(1), "Une question, et c'est rangé");
  assert.equal(basketTitle(2), "Deux questions, et c'est rangé");
  assert.equal(basketTitle(14), "14 questions, et c'est rangé");
});

test('an amount says what enters the cupboards', () => {
  assert.equal(lineAmount(line()), '1 L');
  assert.equal(lineAmount(line({ numberOfPackages: 2, unit: 'g', quantityPerPackage: '500' })), '2 × 500 g');
  assert.equal(lineAmount(line({ numberOfPackages: 3, unit: 'piece' })), '3');
  assert.equal(lineAmount(line({ unit: 'piece', quantityPerPackage: '6' })), '6');
  assert.equal(lineAmount(line({ unit: 'kg', quantityPerPackage: '1,5' })), '1,5 kg');
});

test('a ready line says its date and where it comes from', () => {
  assert.equal(lineDetail(line(), NOW), 'vers le 13\u00a0janvier');
  assert.equal(lineDetail(line({ expirationDate: '2026-12-31', touched: ['expirationDate'] }), NOW), 'avant le 31\u00a0décembre');
  assert.equal(lineDetail(line({ touched: ['expirationDate'] }), NOW), 'sans date');
  assert.equal(lineDetail(line({ resolution: resolution({ provenance: { package: 'habit', storage: 'habit' } }) }), NOW), "vers le 13\u00a0janvier, comme d'habitude");
});
