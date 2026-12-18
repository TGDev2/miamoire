import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deadlineOf } from './deadline.ts';

/** Un lot entamé : son échéance effective arrive bien avant la date imprimée. */
function openedLot(overrides = {}) {
  return {
    daysUntilEffectiveUseBy: 2,
    daysUntilExpiration: 30,
    effectiveUseBy: '2026-07-10',
    expirationDate: '2026-08-07',
    expirationIsEstimated: false,
    effectiveUseByBasis: 'after_opening',
    ...overrides,
  };
}

test('l\'échéance effective l\'emporte sur la date imprimée', () => {
  const deadline = deadlineOf(openedLot());

  assert.equal(deadline.days, 2);
  assert.equal(deadline.date, '2026-07-10');
  assert.equal(deadline.basis, 'after_opening');
});

test('une échéance effective à zéro jour reste zéro, pas la date imprimée', () => {
  assert.equal(deadlineOf(openedLot({ daysUntilEffectiveUseBy: 0 })).days, 0);
});

test('sans échéance effective, l\'échéance imprimée s\'affiche', () => {
  const deadline = deadlineOf(
    openedLot({ daysUntilEffectiveUseBy: null, effectiveUseBy: null, effectiveUseByBasis: null }),
  );

  assert.equal(deadline.days, 30);
  assert.equal(deadline.date, '2026-08-07');
});
