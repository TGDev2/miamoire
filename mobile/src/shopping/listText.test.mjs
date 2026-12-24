import assert from 'node:assert/strict';
import { test } from 'node:test';

import { adviceGround, adviceReason, adviceTitle, byWhen, inOrder, itemAmount, leftText, notWorthBuying } from './listText.ts';

const NOW = new Date(2026, 8, 23, 18);

const advice = (kind, culinaryLabel, extra = {}) => ({
  kind,
  variant: { id: culinaryLabel, culinaryLabel },
  confidence: 'certaine',
  reasoning: 'La raison du serveur.',
  existingShoppingListItemId: null,
  ...extra,
});

const stock = (quantity, unitLabel, earliestExpiration = null) => ({
  variantId: 'v',
  quantity,
  unitLabel,
  quantityIsEstimated: false,
  earliestExpiration,
});

test('an amount is said only when someone gave one, and counted things have no unit', () => {
  assert.equal(itemAmount({ quantity: null, unitLabel: 'g' }), '');
  assert.equal(itemAmount({ quantity: 2, unitLabel: 'unité' }), '2');
  assert.equal(itemAmount({ quantity: 1.5, unitLabel: 'kg' }), '1,5 kg');
});

test('what is in the bag goes under what is left to take, each in its order', () => {
  const items = ['a', 'b', 'c', 'd'].map((id, rank) => ({ id, checked: 0 === rank % 2 }));
  assert.deepEqual(inOrder(items).map(({ id }) => id), ['b', 'd', 'a', 'c']);
});

test('the title of an advice is one short sentence about the food', () => {
  assert.equal(adviceTitle(advice('use_soon_dont_add', 'Carottes')), 'Pas de carottes');
  assert.equal(adviceTitle(advice('dont_rebuy', 'Œufs')), "Assez d'œufs");
  assert.equal(adviceTitle(advice('sufficient_for_planned_meals', 'Riz basmati')), 'Assez de riz basmati');
  assert.equal(adviceTitle(advice('running_out', 'Lait')), 'Bientôt plus de lait');
});

test('the reason is told from the cupboards, and comes from the server without them', () => {
  assert.equal(adviceReason(advice('dont_rebuy', 'Riz'), undefined, NOW), 'La raison du serveur.');
  assert.equal(
    adviceReason(advice('use_soon_dont_add', 'Carottes'), stock(500, 'g', '2026-09-25'), NOW),
    'Il en reste 500 g, à manger avant vendredi.',
  );
  assert.equal(
    adviceReason(advice('use_soon_dont_add', 'Carottes'), stock(500, 'g', '2026-09-20'), NOW),
    'Il en reste 500 g, mais la date est passée.',
  );
  assert.equal(adviceReason(advice('dont_rebuy', 'Œufs'), stock(5, 'unité'), NOW), 'Il en reste 5 : de quoi voir venir.');
});

test('nothing is said to remain when the cupboards could not be read', () => {
  assert.equal(leftText(undefined), '');
});

test('a day to eat before reads as French does', () => {
  assert.equal(byWhen('2026-09-23', NOW), "aujourd'hui");
  assert.equal(byWhen('2026-09-24', NOW), 'demain');
  assert.equal(byWhen('2026-09-26', NOW), 'avant samedi');
  assert.equal(byWhen('2026-11-01', NOW), 'avant le 1er novembre');
});

test('what the list contradicts comes first, and what runs out is not « enough »', () => {
  const found = notWorthBuying([
    advice('dont_rebuy', 'Riz'),
    advice('running_out', 'Lait'),
    advice('use_soon_dont_add', 'Carottes', { existingShoppingListItemId: '7' }),
  ]);
  assert.deepEqual(found.map(({ variant }) => variant.id), ['Carottes', 'Riz']);
});

test('only what runs out asks for attention', () => {
  assert.equal(adviceGround(advice('running_out', 'Lait')), 'coral');
  assert.equal(adviceGround(advice('dont_rebuy', 'Riz')), 'yellow');
  assert.equal(adviceGround(advice('use_soon_dont_add', 'Carottes')), 'green');
});
