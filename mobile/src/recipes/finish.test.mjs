import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exactPriority, finishSections, priorityFor, priorityText, sharesFor } from './finish.ts';

const food = (extra = {}) => ({
  key: 'epinards', label: 'Épinards', quantity: 200, unit: 'g', packaging: null,
  expiresSoon: false, alreadyOpened: false, perishable: false, ...extra,
});

test('a share becomes what the server understands', () => {
  assert.deepEqual(priorityFor(food(), 'any'), { key: 'epinards' });
  assert.deepEqual(priorityFor(food(), 'half'), { key: 'epinards', quantity: 100, unit: 'g' });
  assert.deepEqual(priorityFor(food({ quantity: 5, unit: 'piece' }), 'half'), { key: 'epinards', quantity: 3, unit: 'piece' });
  assert.deepEqual(priorityFor(food(), 'all'), { key: 'epinards', quantity: 200, unit: 'g' });
  assert.deepEqual(priorityFor(food(), 'package'), { key: 'epinards', packages: 1 });
});

test('a quantity being typed never constrains by accident', () => {
  assert.deepEqual(exactPriority(food(), '1,5'), { key: 'epinards', quantity: 1.5, unit: 'g' });
  for (const typed of ['', ' ', '0', '-2', 'abc', '1,']) {
    const { quantity } = exactPriority(food(), typed);
    assert.ok(undefined === quantity || 1 === quantity, typed);
  }
});

test('only the shares that mean something are offered', () => {
  const values = (item) => sharesFor(item).map(({ value }) => value);

  assert.ok(!values(food()).includes('package'));
  assert.ok(values(food({ packaging: { count: 2, size: 400, unit: 'g' } })).includes('package'));
  assert.ok(!values(food({ quantity: 1, unit: 'piece' })).includes('half'));
});

test('what presses comes first, and a search ignores accents', () => {
  const foods = [food({ label: 'Riz' }), food({ label: 'Carottes', perishable: true }), food({ expiresSoon: true, perishable: true }), food({ label: 'Lait', alreadyOpened: true })];

  assert.deepEqual(
    finishSections(foods, '').map(({ title, data }) => [title, data.map(({ label }) => label)]),
    [['Ça presse', ['Épinards', 'Lait']], ['Produits frais', ['Carottes']], ['Le reste', ['Riz']]],
  );
  assert.equal(finishSections(foods, 'epin')[0].data[0].label, 'Épinards');
  assert.deepEqual(finishSections(foods, 'chocolat'), []);
});

test('the wish is said with its quantity', () => {
  assert.equal(priorityText(food(), { key: 'epinards' }), 'Épinards');
  assert.equal(priorityText(food(), { key: 'epinards', quantity: 150, unit: 'g' }), 'Épinards (150 g)');
  assert.equal(priorityText(food(), { key: 'epinards', packages: 2 }), 'Épinards (2 paquets)');
});
