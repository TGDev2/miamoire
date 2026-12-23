import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ALERT_DAYS_BEFORE, alertDateFor, bodyFor, isAlertPending, titleFor } from './expiryRules.ts';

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

/** Wednesday 29 July 2026. */
const lot = { effectiveUseBy: '2026-07-29', displayQuantity: 2, displayUnit: 'pots', variant: { name: 'Yaourts' } };

test('le titre de l\'alerte dit ce que vaut la date', () => {
  const titleOf = (effectiveUseByBasis) => titleFor({ ...lot, effectiveUseByBasis });

  assert.equal(titleOf('frozen'), 'Yaourts : toujours au congélateur');
  assert.equal(titleOf('thawed'), "Yaourts, décongelé : à manger d'ici mercredi");
  assert.equal(titleOf('estimated'), "Yaourts : un coup d'œil ?");
  assert.equal(titleOf('after_opening'), "Yaourts, entamé : à finir d'ici mercredi");
  assert.equal(titleOf('printed'), "Yaourts : à manger d'ici mercredi");
});

test('le corps de l\'alerte dit ce qu\'il reste, et nuance une date qui n\'est pas imprimée', () => {
  const bodyOf = (effectiveUseByBasis) => bodyFor({ ...lot, effectiveUseByBasis });

  assert.equal(bodyOf('printed'), "Il en reste 2 pots. À manger jusqu'au 29 juillet.");
  assert.equal(bodyOf('estimated'), "Il en reste 2 pots. Tient sans doute jusqu'au 29 juillet : vérifiez avant de cuisiner.");
  assert.equal(bodyOf('frozen'), 'Il en reste 2 pots. Meilleur avant le 29 juillet, toujours sain après.');
});

test('une alerte sans date connue ne promet aucun jour', () => {
  const undated = { ...lot, effectiveUseBy: null, effectiveUseByBasis: 'printed' };

  assert.equal(titleFor(undated), 'Yaourts : à manger bientôt');
  assert.equal(bodyFor(undated), 'Il en reste 2 pots.');
});

test('la programmation des alertes s\'appuie sur les règles pures', () => {
  const expiry = readFileSync(new URL('./expiry.ts', import.meta.url), 'utf8');

  assert.ok(expiry.includes('./expiryRules'), 'expiry.ts importe ./expiryRules');
  assert.ok(!expiry.includes('function alertDateFor'), 'expiry.ts ne définit plus alertDateFor');
  assert.ok(!expiry.includes('function titleFor'), 'expiry.ts ne définit plus titleFor');
  assert.ok(expiry.includes('isAlertPending('), 'expiry.ts appelle isAlertPending');
});
