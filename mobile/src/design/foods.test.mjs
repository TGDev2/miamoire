import assert from 'node:assert/strict';
import { test } from 'node:test';

import { foodArt } from './art.ts';
import { artFor } from './foods.ts';

const cases = {
  spinach: ['Épinards frais', 'Salade verte', 'Roquette'],
  cream: ['Crème', 'crème fraîche', 'Creme liquide 30 %', 'Mascarpone'],
  yogurt: ['Yaourts nature', 'Fromage blanc', 'Petits suisses'],
  cheese: ['Comté', 'Fromage râpé'],
  eggs: ['Œufs', '6 oeufs bio'],
  potato: ['Pommes de terre', 'Patate douce'],
  can: ['Tomates (en conserve)', 'Pois chiches', 'Lentilles vertes'],
  peas: ['Petits pois surgelés'],
  tomato: ['Tomates cerises'],
  meat: ['Escalopes de poulet', 'Lardons fumés'],
  pasta: ['Pâtes', 'Tagliatelles aux œufs frais'],
  milk: ['Lait demi-écrémé'],
  butter: ['Beurre doux'],
  bread: ['Pain de mie', 'Baguette'],
  rice: ['Riz basmati'],
  leftovers: ['Reste de gratin'],
};

test('a food gets the drawing its name calls for', () => {
  for (const [art, names] of Object.entries(cases)) {
    for (const name of names) assert.equal(artFor(name), art, name);
  }
});

test('a name that only contains another food is not drawn as that food', () => {
  for (const name of ['Beurre de cacahuète', 'Lait de coco', "Pain d'épices", 'Crème dessert', 'Crème de marrons']) {
    assert.equal(artFor(name), 'box', name);
  }
});

test('an unknown food gets the plain box, a spice always gets the jar', () => {
  assert.equal(artFor('Tofu soyeux'), 'box');
  assert.equal(artFor(''), 'box');
  assert.equal(artFor('Cumin moulu', true), 'spice');
});

test('no drawing is empty', () => {
  for (const [name, markup] of Object.entries(foodArt)) assert.ok(markup.startsWith('<'), name);
});
