import assert from 'node:assert/strict';
import { test } from 'node:test';

import { confirmationLineText } from './spiceDisplay.ts';

test('la confirmation dit le niveau du pot pour une épice, pas une quantité de pièces', () => {
  const line = {
    label: 'Cumin moulu',
    applied: 0.188,
    unit: 'piece',
    quantityWasEstimated: true,
    spiceLevelAfter: 'quarter',
  };

  assert.equal(confirmationLineText(line), 'Cumin moulu : niveau un quart');
});

test('la confirmation garde la quantité pour un aliment ordinaire', () => {
  assert.equal(
    confirmationLineText({ label: 'Pois chiches', applied: 50, unit: 'g', quantityWasEstimated: false }),
    'Pois chiches : 50 g',
  );
  assert.equal(
    confirmationLineText({ label: 'Riz', applied: 100, unit: 'g', quantityWasEstimated: true }),
    'Riz : 100 g (quantité estimée, à vérifier)',
  );
});

test('la confirmation lit un pot vide comme un niveau, jamais comme une quantité', () => {
  assert.equal(
    confirmationLineText({ label: 'Paprika', applied: 0, unit: 'piece', quantityWasEstimated: false, spiceLevelAfter: 'empty' }),
    'Paprika : niveau vide',
  );
});
