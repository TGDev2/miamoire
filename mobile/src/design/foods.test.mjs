import assert from 'node:assert/strict';
import { test } from 'node:test';

import { foodArt } from './art.ts';
import { artFor } from './foods.ts';

const cases = {
  spinach: ['Épinards frais', 'Salade verte', 'Roquette'],
  cream: ['Crème', 'crème fraîche', 'Creme liquide 30 %', 'Crème légère épaisse', 'Mascarpone'],
  yogurt: ['Yaourts nature', 'Fromage blanc', 'Petits suisses'],
  cheese: ['Comté', 'Fromage râpé'],
  eggs: ['Œufs', '6 oeufs bio'],
  potato: ['Pommes de terre', 'Patate douce', 'Frites surgelées'],
  can: ['Tomates (en conserve)', 'Pois chiches', 'Lentilles vertes'],
  peas: ['Petits pois surgelés'],
  tomato: ['Tomates cerises'],
  meat: ['Escalopes de poulet', 'Cuisses de canard'],
  steak: ['Filet mignon de porc', 'Paupiettes de veau', 'Lardons fumés'],
  sausage: ['Saucisses de Toulouse', 'Crépinettes', 'Chipolatas'],
  cauliflower: ['Chou-fleur surgelé', 'Choux fleurs'],
  broccoli: ['Brocolis'],
  onion: ['Oignons émincés', 'Échalotes'],
  mushroom: ['Champignons de Paris'],
  beans: ['Haricots verts extra-fins'],
  corn: ['Maïs doux'],
  zucchini: ['Courgettes'],
  bottle: ["Huile d'olive", 'Vinaigre balsamique', 'Vin blanc'],
  fruit: ['Pommes golden'],
  pasta: ['Pâtes', 'Tagliatelles aux œufs frais', 'Crozets de Savoie', 'Gnocchi'],
  milk: ['Lait demi-écrémé'],
  butter: ['Beurre doux'],
  bread: ['Pain de mie au lait', 'Baguette'],
  rice: ['Riz basmati'],
  leftovers: ['Reste de gratin'],
};

test('a food gets the drawing its name calls for', () => {
  for (const [art, names] of Object.entries(cases)) {
    for (const name of names) assert.equal(artFor(name), art, name);
  }
});

test('a name that only contains another food is not drawn as that food', () => {
  for (const name of ['Beurre de cacahuète', 'Lait de coco', "Pain d'épices", 'Crème dessert', 'Crème de marrons', 'Chocolat au lait', 'Chips de pommes de terre']) {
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
