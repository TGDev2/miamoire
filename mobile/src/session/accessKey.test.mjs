import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatAccessKey } from './accessKey.ts';

test('un code tapé en minuscules, avec espaces et tirets déplacés, reprend sa forme canonique', () => {
  assert.equal(formatAccessKey('k7m2 9qxr-4tvc8nhd3jpc'), 'K7M2-9QXR-4TVC-8NHD-3JPC');
});

test('un code déjà canonique est rendu inchangé', () => {
  assert.equal(formatAccessKey('K7M2-9QXR-4TVC-8NHD-3JPC'), 'K7M2-9QXR-4TVC-8NHD-3JPC');
});

test('un début de code se met en majuscules et en groupes de quatre', () => {
  assert.equal(formatAccessKey('abc'), 'ABC');
  assert.equal(formatAccessKey('ab-cde'), 'ABCD-E');
});

test('un code vide reste vide', () => {
  assert.equal(formatAccessKey(''), '');
});
