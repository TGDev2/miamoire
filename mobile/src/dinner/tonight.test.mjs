import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { datedFoods, daysUntil, dishLine, isoDay, listText, pressing, savedBy, savesTitle, tonight, wasDinner, whenText } from './tonight.ts';

/** Wednesday 23 December 2026, in the evening. */
const now = new Date(2026, 11, 23, 19, 30);
const part = (useBy, extra = {}) => ({ useBy, frozen: false, ...extra });
const food = (key, ...deadlines) => ({ key, label: key, deadlines });
const none = { state: 'none', id: null, ideas: [], failure: null, cookedName: null };
const show = (extra) => tonight({ dinner: none, ingredients: [food('riz')], entries: [], searching: false, asked: true, now, ...extra });

test('a deadline is said the way one says it', () => {
  const said = (iso) => whenText(daysUntil(iso, now), iso);

  assert.equal(said('2026-12-22'), 'date passée');
  assert.equal(said('2026-12-23'), "aujourd'hui");
  assert.equal(said('2026-12-24'), 'demain');
  assert.equal(said('2026-12-25'), 'vendredi');
  assert.equal(said('2026-12-30'), '30 décembre');
  assert.equal(said('2027-01-01'), '1er janvier');
  assert.equal(isoDay(now), '2026-12-23');
});

test('the closest real deadline of each food counts, neither the freezer nor a passed date', () => {
  const foods = datedFoods(
    [
      food('comté', part('2027-01-20')),
      food('crème', part('2026-12-30'), part('2026-12-24')),
      food('poulet', part('2026-12-23', { frozen: true })),
      food('riz', part(null)),
      food('lait', part('2026-12-01'), part('2026-12-26')),
    ],
    now,
  );

  assert.deepEqual(foods.map(({ key, days }) => [key, days]), [['crème', 1], ['lait', 3], ['comté', 28]]);
  assert.deepEqual(pressing(foods).map(({ key }) => key), ['crème', 'lait']);
});

test('a dish says what it saves, and what it leaves', () => {
  const foods = datedFoods([food('crème', part('2026-12-24')), food('épinards', part('2026-12-23')), food('comté', part('2027-01-20'))], now);
  const recipe = { ingredientsFromInventory: [{ key: 'crème' }, { key: 'comté' }, {}], stockConsumptionProposal: [] };
  const { saved, left } = savedBy(recipe, foods);

  assert.deepEqual(saved.map(({ key }) => key), ['crème']);
  assert.deepEqual(left.map(({ key }) => key), ['épinards']);
  assert.equal(savesTitle(3), 'Ce plat sauve trois aliments');
  assert.equal(savesTitle(1), 'Ce plat sauve un aliment');
  assert.equal(listText(['Crème fraîche', 'Sauce BBQ', 'Comté']), 'crème fraîche, Sauce BBQ et comté');
});

test('the line of a dish never promises more than what was checked', () => {
  const recipe = (status, missing = []) => ({ preparationTime: 20, missingIngredients: missing, plan: { status } });

  assert.equal(dishLine(recipe('ready')), '20 minutes, et vous avez déjà tout.');
  assert.equal(dishLine(recipe('ready'), true), '20 min, vous avez déjà tout');
  assert.equal(dishLine(recipe('ready', [{ label: 'Beurre', essential: true }, { label: 'persil', essential: false }])), '20 minutes, il manque : beurre.');
  assert.ok(!dishLine(recipe('safety_unknown')).includes('déjà tout'));
  assert.ok(!dishLine(recipe('needs_reassociation')).includes('déjà tout'));
});

test('what the household decided comes before what was prepared', () => {
  const ready = { ...none, state: 'ready', id: 'x', ideas: [{ index: 0 }] };
  const entry = { date: '2026-12-23', mealSlot: 'dinner' };

  assert.equal(show({ dinner: { ...ready, state: 'cooked', cookedName: 'Riz' }, entries: [entry] }).kind, 'cooked');
  assert.equal(show({ dinner: ready, entries: [entry] }).kind, 'planned');
  assert.equal(show({ dinner: ready, entries: [{ ...entry, mealSlot: 'lunch' }, { ...entry, date: '2026-12-24' }] }).kind, 'ideas');
});

test('the table waits, fails, or stays quiet', () => {
  assert.equal(show({ searching: true }).kind, 'searching');
  assert.equal(show({ dinner: { ...none, state: 'preparing' } }).kind, 'searching');
  assert.deepEqual(show({ dinner: { ...none, state: 'failed', failure: 'Écartées' } }), { kind: 'failed', reason: 'Écartées' });
  assert.equal(show({ ingredients: [] }).kind, 'empty');
  assert.deepEqual(show({}), { kind: 'calm', missed: false });
});

test('a search nobody asked for fails without breaking the evening', () => {
  const failed = { ...none, state: 'failed', failure: 'Écartées' };

  assert.deepEqual(show({ dinner: failed, asked: false }), { kind: 'calm', missed: true });
});

test('the model is only ever called from a button', () => {
  const source = readFileSync(new URL('../../app/(tabs)/today.tsx', import.meta.url), 'utf8');
  const calls = source.split('\n').filter((line) => line.includes('prepare('));

  assert.ok(calls.length > 0, 'nothing calls the search any more');
  for (const call of calls) assert.match(call, /on(Press|Action)=/, call.trim());
});

test('a recipe made in the evening was the dinner, the dish of the evening always is', () => {
  assert.equal(wasDinner(false, now), true);
  assert.equal(wasDinner(false, new Date(2026, 11, 23, 12, 30)), false);
  assert.equal(wasDinner(true, new Date(2026, 11, 23, 12, 30)), true);
});
