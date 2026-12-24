import assert from 'node:assert/strict';
import { test } from 'node:test';

import { foodName } from './foodName.ts';

test('the notes of the model are not part of the name', () => {
  assert.equal(foodName('Cotes de Porc Échine (pavé / côte) (environ 180 g la pièce, 540 g au total) - à décongeler'), 'Cotes de Porc Échine');
  assert.equal(foodName('Pomme de terre (entier) (environ 600 g) - frais, ouvert'), 'Pomme de terre');
  assert.equal(foodName('Carottes en rondelles, Surgelé (en tranches) - surgelé'), 'Carottes en rondelles');
  assert.equal(foodName('Vinaigre Balsamique de Modène 500ml - ouvert'), 'Vinaigre Balsamique de Modène');
});

test('what the shop writes for itself is not part of the name', () => {
  assert.equal(foodName('500G Spaghetti Court'), 'Spaghetti Court');
  assert.equal(foodName('Fleur de sel (sec / déshydraté)'), 'Fleur de sel');
  assert.equal(foodName('Yaourts nature 8 x 125 g'), 'Yaourts nature');
  assert.equal(foodName('La sauce italienne à la viande rôtie (3 x 3021690017670)'), 'La sauce italienne à la viande rôtie');
  assert.equal(foodName('30 boulettes au bœuf'), '30 boulettes au bœuf');
  assert.equal(foodName('Crème UHT 12 % Mat. Gr.'), 'Crème UHT 12 % Mat. Gr.');
});

test('what may be the reason it was bought stays', () => {
  for (const label of ['Lait (sans lactose)', 'Pâtes - sans gluten', 'Vin blanc cuisine (déjà cuit)', 'Chou-fleur', 'Lait demi-écrémé', 'Riz']) {
    assert.equal(foodName(label), label);
  }
  assert.equal(foodName('Lait (sans lactose) - ouvert'), 'Lait (sans lactose)');
});
