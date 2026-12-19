import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ALERT_DAYS_BEFORE, alertDateFor, isAlertPending, titleFor } from './expiryRules.ts';

/** Composantes locales d'une date : une chaîne ISO dépendrait du fuseau. */
function local(date) {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hours: date.getHours(),
    minutes: date.getMinutes(),
    seconds: date.getSeconds(),
    milliseconds: date.getMilliseconds(),
  };
}

test('l\'alerte arrive trois jours avant l\'échéance', () => {
  assert.equal(ALERT_DAYS_BEFORE, 3);
});

test('l\'alerte tombe à 9 h, trois jours avant l\'échéance effective', () => {
  const alert = alertDateFor({ effectiveUseBy: '2026-07-29', remainingQuantity: 1 });

  assert.ok(alert instanceof Date);
  assert.deepEqual(local(alert), {
    year: 2026,
    month: 7,
    day: 26,
    hours: 9,
    minutes: 0,
    seconds: 0,
    milliseconds: 0,
  });
});

test('trois jours avant le 2 août, c\'est le 30 juillet à 9 h', () => {
  const alert = alertDateFor({ effectiveUseBy: '2026-08-02', remainingQuantity: 1 });

  assert.ok(alert instanceof Date);
  const { year, month, day, hours, minutes } = local(alert);
  assert.deepEqual({ year, month, day, hours, minutes }, { year: 2026, month: 7, day: 30, hours: 9, minutes: 0 });
});

test('pas d\'alerte sans échéance effective', () => {
  assert.equal(alertDateFor({ effectiveUseBy: null, remainingQuantity: 1 }), null);
});

test('pas d\'alerte pour un lot épuisé', () => {
  assert.equal(alertDateFor({ effectiveUseBy: '2026-07-29', remainingQuantity: 0 }), null);
  assert.equal(alertDateFor({ effectiveUseBy: '2026-07-29', remainingQuantity: -1 }), null);
});

test('pas d\'alerte pour une date mal formée', () => {
  assert.equal(alertDateFor({ effectiveUseBy: '', remainingQuantity: 1 }), null);
  assert.equal(alertDateFor({ effectiveUseBy: '2026-07', remainingQuantity: 1 }), null);
});

test('une alerte absente, échue ou à l\'instant même n\'est pas à programmer', () => {
  const now = new Date(2026, 6, 26, 9, 0, 0, 0).getTime();

  assert.equal(isAlertPending(null, now), false);
  assert.equal(isAlertPending(new Date(now), now), false);
  assert.equal(isAlertPending(new Date(now - 1), now), false);
});

test('une alerte à venir est à programmer', () => {
  const now = new Date(2026, 6, 26, 9, 0, 0, 0).getTime();

  assert.equal(isAlertPending(new Date(now + 1), now), true);
});

test('le titre de l\'alerte dit ce que vaut la date', () => {
  const titleOf = (effectiveUseByBasis) => titleFor({ effectiveUseByBasis, variant: { name: 'Yaourt' } });

  assert.equal(titleOf('frozen'), 'Yaourt attend au congélateur depuis longtemps');
  assert.equal(titleOf('thawed'), 'Yaourt, décongelé, est à consommer');
  assert.equal(titleOf('estimated'), 'Yaourt est à vérifier');
  assert.equal(titleOf('after_opening'), 'Yaourt, entamé, périme bientôt');
  assert.equal(titleOf('printed'), 'Yaourt périme bientôt');
});

test('la programmation des alertes s\'appuie sur les règles pures', () => {
  const expiry = readFileSync(new URL('./expiry.ts', import.meta.url), 'utf8');

  assert.ok(expiry.includes('./expiryRules'), 'expiry.ts importe ./expiryRules');
  assert.ok(!expiry.includes('function alertDateFor'), 'expiry.ts ne définit plus alertDateFor');
  assert.ok(!expiry.includes('function titleFor'), 'expiry.ts ne définit plus titleFor');
  assert.ok(expiry.includes('isAlertPending('), 'expiry.ts appelle isAlertPending');
});
