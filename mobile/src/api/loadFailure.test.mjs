import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadFailureText } from './loadFailure.ts';

test('an unreachable server is said without its address', () => {
  const text = loadFailureText({ status: 0, message: 'Serveur injoignable (http://192.168.1.61:8000/api).' });

  assert.ok(text.includes("Rien n'est perdu"));
  assert.ok(!text.includes('http'));
});

test('a refusal keeps the reason the server gives', () => {
  assert.equal(loadFailureText({ status: 422, message: 'Catégorie inconnue.' }), 'Catégorie inconnue.');
  assert.equal(loadFailureText(new Error('Lecture impossible.')), 'Lecture impossible.');
});

test('a failure without a message still says something', () => {
  for (const failure of [null, undefined, {}, { status: 500, message: '' }, 'boom']) {
    assert.ok(loadFailureText(failure).length > 0);
  }
});
