import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  amountText,
  dateText,
  describe,
  eatFirst,
  groupStock,
  matches,
  movementText,
  nameOf,
  ofFood,
  oneLess,
  pastDate,
  rowDetail,
  shareOf,
  weekAhead,
} from './stockText.ts';

const NOW = new Date(2026, 11, 24, 12);
const dayIn = (days) => {
  const date = new Date(2026, 11, 24 + days, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const food = (name, days, over = {}) => ({
  id: name,
  variant: { culinaryLabel: name, name, brand: null, category: 'Frais' },
  displayQuantity: 200,
  displayUnit: 'g',
  quantityIsEstimated: false,
  remainingQuantity: 200,
  packageSize: 200,
  openPackageQuantity: null,
  isDiscreteUnit: false,
  storageLocation: 'fridge',
  packages: [{}],
  isOpened: false,
  expirationDate: null === days ? null : dayIn(days),
  daysUntilExpiration: days,
  effectiveUseBy: null === days ? null : dayIn(days),
  daysUntilEffectiveUseBy: days,
  expirationIsEstimated: false,
  effectiveUseByBasis: null === days ? null : 'printed',
  frozenAt: null,
  spice: null,
  ...over,
});
const frozen = (name, days, over) => food(name, days, { storageLocation: 'freezer', effectiveUseByBasis: 'frozen', frozenAt: dayIn(-30), ...over });
const spice = (name, level = 'half', levelLabel = 'À moitié') => food(name, null, { spice: { level, levelLabel }, storageLocation: 'pantry' });
const names = (items) => items.map(({ id }) => id);

test('an amount reads like one says it', () => {
  assert.equal(amountText({ displayQuantity: 6.75, displayUnit: 'kg', quantityIsEstimated: true }), 'environ 6,75 kg');
  assert.equal(amountText({ displayQuantity: 5, displayUnit: 'unité', quantityIsEstimated: false }), '5');
  assert.equal(amountText({ displayQuantity: 3, displayUnit: 'portion', quantityIsEstimated: false }), '3 portions');
  assert.equal(amountText({ displayQuantity: 1, displayUnit: 'portion', quantityIsEstimated: false }), '1 portion');
});

test('the list goes from what presses to what waits', () => {
  const groups = groupStock([spice('Cumin'), food('Riz', null), frozen('Pois', 90), food('Miel', 400), food('Comté', 9), food('Lait', 2), food('Crème', 0), food('Lardons', -1)]);

  assert.deepEqual(
    groups.map(({ title, data }) => [title, names(data)]),
    [
      ['Date passée', ['Lardons']],
      ['Cette semaine', ['Crème', 'Lait']],
      ['Ce mois-ci', ['Comté']],
      ['Plus tard', ['Miel']],
      ['Au congélateur', ['Pois']],
      ['Sans date', ['Riz']],
      ['Épices', ['Cumin']],
    ],
  );
});

test('the plates never offer what is past its date, frozen, or far away', () => {
  const items = [food('Lardons', -1), frozen('Pois', 2), food('Miel', 400), food('Comté', 9), food('Crème', 0), food('Lait', 2), food('Œufs', 12)];

  assert.deepEqual(names(eatFirst(items)), ['Crème', 'Lait', 'Comté']);
  assert.equal(pastDate(items), 1);
});

test('the week counts what falls due, and says nothing when it is empty', () => {
  assert.deepEqual(weekAhead([food('Crème', 0), food('Lait', 0), food('Riz', 6), food('Comté', 9), frozen('Pois', 1)]), [2, 0, 0, 0, 0, 0, 1]);
  assert.equal(weekAhead([food('Comté', 9)]), null);
});

test('a date says when, says when it is guessed, and never presses in the freezer', () => {
  assert.deepEqual(dateText(food('Lait', 1), NOW), { text: 'demain', pressing: true });
  assert.deepEqual(dateText(food('Pommes', 20, { expirationIsEstimated: true }), NOW), { text: 'vers le 13\u00a0janvier', pressing: false });
  assert.deepEqual(dateText(frozen('Pois', -40), NOW), { text: 'depuis longtemps', pressing: false });
  assert.equal(dateText(food('Riz', null), NOW).text, '');
  assert.equal(dateText(spice('Cumin'), NOW).text, 'à moitié');
});

test('the search ignores accents and case, and reads the brand', () => {
  const none = { needle: '', location: null, day: null };
  const cream = food('Crème fraîche', 1, { variant: { culinaryLabel: 'Crème fraîche', name: 'Crème', brand: 'La Vachère', category: 'Frais' } });

  assert.ok(matches(cream, { ...none, needle: 'CREME' }));
  assert.ok(matches(cream, { ...none, needle: 'vachere' }));
  assert.ok(!matches(cream, { ...none, needle: 'lait' }));
  assert.ok(matches(cream, { ...none, day: 1, location: 'fridge' }));
  assert.ok(!matches(cream, { ...none, location: 'pantry' }));
});

test('the sentence under a food says what there is and until when', () => {
  assert.equal(describe(food('Lait', 1), NOW), '200 g au frigo, à manger demain.');
  assert.equal(describe(food('Lait', -2), NOW), '200 g au frigo. La date est dépassée depuis le 22 décembre.');
  assert.match(describe(food('Pommes', -2, { expirationIsEstimated: true }), NOW), /fiez-vous à son aspect/);
  assert.match(describe(frozen('Pois', 90), NOW), /^200 g au congélateur depuis le 24 novembre\. Meilleur avant mars 2027, et sain après\.$/);
  assert.equal(describe(food('Riz', null), NOW), '200 g au frigo. Sans date.');
  assert.equal(describe(spice('Cumin'), NOW), 'Pot à moitié plein, dans le placard.');
});

test('a row does not repeat the freezer under its own title', () => {
  assert.equal(rowDetail(frozen('Pois', 90), true), '200 g');
  assert.equal(rowDetail(food('Lait', 2, { isOpened: true })), '200 g, frigo, entamé');
});

test('one less takes an egg, not the box; and the open pack first', () => {
  const eggs = food('Œufs', 12, { isDiscreteUnit: true, displayQuantity: 6, remainingQuantity: 6, packageSize: 6 });
  assert.deepEqual(oneLess(eggs), { request: { mode: 'units', delta: -1 }, displayed: 5 });

  const pasta = food('Pâtes', 300, { displayQuantity: 1.2, displayUnit: 'kg', remainingQuantity: 1200, packageSize: 500, openPackageQuantity: 200 });
  assert.deepEqual(oneLess(pasta), { request: { mode: 'package' }, displayed: 1 });
  assert.equal(oneLess({ ...pasta, openPackageQuantity: null }).displayed, 0.7);
});

test('a share of what is left keeps pieces whole', () => {
  assert.equal(shareOf({ remainingQuantity: 5, isDiscreteUnit: true }, 0.25), 1);
  assert.equal(shareOf({ remainingQuantity: 250, isDiscreteUnit: false }, 0.25), 62.5);
});

test('the history speaks plainly, and shows a reason only when it says more', () => {
  const line = { id: '1', unit: 'g', author: 'Léa', operationId: null, createdAt: '2026-12-20T10:00:00', typeLabel: '' };

  const thrown = movementText({ ...line, type: 'deletion', quantity: -350, remainingAfter: 0, reason: 'Produit jeté' });
  assert.equal(thrown.change, '− 350 g');
  assert.equal(thrown.title, 'Jeté par Léa');
  assert.ok(thrown.lost);
  assert.match(thrown.detail, /^20 décembre.*il n'en restait plus$/);

  const cooked = movementText({ ...line, type: 'consumption', quantity: -80, remainingAfter: 300, reason: 'Recette : Gratin de pâtes' });
  assert.equal(cooked.title, 'Cuisiné par Léa');
  assert.match(cooked.detail, /^Gratin de pâtes, .*il en restait 300 g$/);
});

test('the name loses what the shop and the server add, and the shape goes under it when it matters', () => {
  const chicken = (cut, cutLabel) =>
    food('Blanc de poulet', 1, { variant: { culinaryLabel: `Blanc de poulet (${cutLabel.toLowerCase()})`, name: 'Blanc de poulet', brand: null, cut, cutLabel } });

  assert.equal(nameOf(chicken('whole', 'Entier')), 'Blanc de poulet');
  assert.equal(rowDetail(chicken('whole', 'Entier')), '200 g, frigo');
  assert.equal(rowDetail(chicken('slices', 'En tranches')), '200 g, frigo, en tranches');
  assert.equal(rowDetail(food('Oignons émincés', 1, { variant: { culinaryLabel: 'Oignons émincés', name: '', brand: null, cut: 'strips', cutLabel: 'Émincé' } })), '200 g, frigo');
});

test('a jar never says it is open, and pieces are not counted twice', () => {
  assert.equal(rowDetail(spice('Cumin')), 'placard');
  assert.equal(rowDetail({ ...spice('Cumin'), isOpened: true }), 'placard');
  const parcels = food('Paupiettes', 20, { isDiscreteUnit: true, displayQuantity: 16, displayUnit: 'unité', packages: Array(16).fill({}) });
  assert.match(describe(parcels, NOW), /^16 au frigo, à manger/);
});

test('« de » before a food', () => {
  assert.equal(ofFood("huile d'olive"), "d'huile d'olive");
  assert.equal(ofFood('œufs'), "d'œufs");
  assert.equal(ofFood('épinards'), "d'épinards");
  assert.equal(ofFood('haricots verts'), 'de haricots verts');
  assert.equal(ofFood('riz'), 'de riz');
});
