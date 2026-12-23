import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groundFor, plateFor } from './dishes.ts';

const recipe = (recipeName, ...labels) => ({ recipeName, ingredientsFromInventory: labels.map((label) => ({ label })) });

test('the name of the dish decides what is on the plate', () => {
  assert.deepEqual(plateFor(recipe('Tagliatelles saumon épinards')), { dish: 'pasta' });
  assert.deepEqual(plateFor(recipe('Velouté de carottes au comté')), { dish: 'soup' });
  assert.deepEqual(plateFor(recipe('Riz sauté aux carottes')), { dish: 'rice' });
  assert.deepEqual(plateFor(recipe('Omelette aux épinards')), { dish: 'omelette' });
});

test('without a known dish, a food of the recipe is shown', () => {
  assert.deepEqual(plateFor(recipe('Poulet rôti')), { dish: 'empty', food: 'meat' });
  assert.deepEqual(plateFor(recipe('Poêlée du soir', 'Sel', 'Carottes')), { dish: 'empty', food: 'carrot' });
});

test('what the name says first is what one eats', () => {
  assert.deepEqual(plateFor(recipe('Filet mignon au four, riz et champignons')), { dish: 'empty', food: 'steak' });
  assert.deepEqual(plateFor(recipe('Tourte aux pommes de terre et lardons')), { dish: 'tart' });
  assert.deepEqual(plateFor(recipe('Gratin de crozets au reblochon')), { dish: 'gratin' });
  assert.deepEqual(plateFor(recipe('Cocotte de paupiettes aux carottes')), { dish: 'stew' });
  assert.deepEqual(plateFor(recipe('Salade de poulet croustillant')), { dish: 'leaves' });
});

test('a jar or a bottle is never the dish', () => {
  assert.deepEqual(plateFor(recipe('Surprise au vin blanc', 'Crème fraîche', 'Oignons', 'Brocolis')), { dish: 'empty', food: 'broccoli' });
});

test('nothing recognised never draws a food that is not there', () => {
  assert.deepEqual(plateFor(recipe('Surprise du chef', 'Tofu')), { dish: 'cutlery' });
});

test('neighbouring ideas do not share a ground', () => {
  assert.equal(new Set([0, 1, 2].map(groundFor)).size, 3);
});
