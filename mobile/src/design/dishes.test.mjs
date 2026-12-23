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

test('nothing recognised never draws a food that is not there', () => {
  assert.deepEqual(plateFor(recipe('Surprise du chef', 'Tofu')), { dish: 'cutlery' });
});

test('neighbouring ideas do not share a ground', () => {
  assert.equal(new Set([0, 1, 2].map(groundFor)).size, 3);
});
