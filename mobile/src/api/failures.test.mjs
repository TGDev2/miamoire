import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { classifyStartupFailure, shouldSignOut } from './failures.ts';

/** Texte d'une source de l'application, relu pour vérifier son câblage. */
function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

test('un code refusé (401 ou 404) au démarrage renvoie à la mise en route', () => {
  assert.equal(classifyStartupFailure({ status: 401 }), 'refused');
  assert.equal(classifyStartupFailure({ status: 404 }), 'refused');
});

test('toute autre réponse ou panne au démarrage garde le foyer', () => {
  for (const status of [0, -1, 400, 500, 502, 503]) {
    assert.equal(classifyStartupFailure({ status }), 'unreachable', `status ${status}`);
  }
});

test('une erreur sans statut, une absence d\'erreur ou une chaîne gardent le foyer', () => {
  assert.equal(classifyStartupFailure(new Error('Network request failed')), 'unreachable');
  assert.equal(classifyStartupFailure(null), 'unreachable');
  assert.equal(classifyStartupFailure(undefined), 'unreachable');
  assert.equal(classifyStartupFailure('Network request failed'), 'unreachable');
});

test('seul un 401 sur une requête du foyer déconnecte', () => {
  assert.equal(shouldSignOut(401, false), true);
});

test('un 401 sur une requête anonyme ne déconnecte pas', () => {
  assert.equal(shouldSignOut(401, true), false);
});

test('les autres statuts ne déconnectent pas', () => {
  for (const status of [0, 403, 404, 500]) {
    assert.equal(shouldSignOut(status, false), false, `status ${status}`);
  }
});

test('le client délègue la déconnexion sur 401 à shouldSignOut', () => {
  assert.ok(source('./client.ts').includes('shouldSignOut(response.status, anonymous)'));
});

test('la session classe l\'échec du démarrage avant de vider l\'identité', () => {
  assert.ok(source('../session/SessionContext.tsx').includes('classifyStartupFailure('));
});

test('l\'écran d\'accueil affiche « Serveur injoignable » pendant une panne', () => {
  const index = source('../../app/index.tsx');

  assert.ok(index.includes('isUnreachable'), 'app/index.tsx lit isUnreachable');
  assert.ok(index.includes('Serveur injoignable'), 'app/index.tsx affiche « Serveur injoignable »');
});

test('les onglets ne renvoient pas à la mise en route pendant une panne', () => {
  assert.ok(source('../../app/(tabs)/_layout.tsx').includes('isUnreachable'));
});
