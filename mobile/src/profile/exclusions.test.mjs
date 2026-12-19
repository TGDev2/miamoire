import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Loaded per test so that each guarantee reports its own failure. */
async function applyExclusionChange(current, change) {
  const module = await import('./exclusions.ts');
  return module.applyExclusionChange(current, change);
}

/** Texte d'une source de l'application, relu pour vérifier son câblage. */
function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

function exclusion(label, severity) {
  return { label, severity };
}

test('ajouter une exclusion absente la place en fin de liste', async () => {
  const current = [exclusion('Lait', 'allergy'), exclusion('Gluten', 'diet')];

  const next = await applyExclusionChange(current, { kind: 'put', label: 'Porc', severity: 'preference' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Gluten', 'diet'), exclusion('Porc', 'preference')]);
});

test('changer la sévérité d\'une exclusion présente la garde à sa place', async () => {
  const current = [exclusion('Lait', 'allergy'), exclusion('Gluten', 'diet'), exclusion('Porc', 'diet')];

  const next = await applyExclusionChange(current, { kind: 'put', label: 'Gluten', severity: 'allergy' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Gluten', 'allergy'), exclusion('Porc', 'diet')]);
});

test('retirer une exclusion présente l\'enlève de la liste', async () => {
  const current = [exclusion('Lait', 'allergy'), exclusion('Gluten', 'diet'), exclusion('Porc', 'diet')];

  const next = await applyExclusionChange(current, { kind: 'remove', label: 'Gluten' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')]);
});

test('retirer une exclusion absente rend une liste égale', async () => {
  const current = [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')];

  const next = await applyExclusionChange(current, { kind: 'remove', label: 'Gluten' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')]);
});

test('la liste reçue n\'est jamais modifiée', async () => {
  const changes = [
    { kind: 'put', label: 'Porc', severity: 'diet' },
    { kind: 'put', label: 'Lait', severity: 'preference' },
    { kind: 'put', label: '  Lait  ', severity: 'diet' },
    { kind: 'put', label: '   ', severity: 'diet' },
    { kind: 'remove', label: 'Lait' },
    { kind: 'remove', label: 'Gluten' },
  ];

  for (const change of changes) {
    const current = [exclusion('Lait', 'allergy'), exclusion('Arachides', 'allergy')];
    const snapshot = structuredClone(current);

    await applyExclusionChange(current, change);

    assert.deepEqual(current, snapshot, JSON.stringify(change));
  }
});

test('l\'exclusion ajoutée sur un autre téléphone est conservée par l\'ajout suivant', async () => {
  // The list as reread from the server, just before the change.
  const fresh = [exclusion('Lait', 'allergy'), exclusion('Arachides', 'allergy')];

  const next = await applyExclusionChange(fresh, { kind: 'put', label: 'Porc', severity: 'diet' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Arachides', 'allergy'), exclusion('Porc', 'diet')]);
});

test('un libellé entouré d\'espaces désigne l\'exclusion de même libellé et garde son libellé', async () => {
  const current = [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')];

  const next = await applyExclusionChange(current, { kind: 'put', label: '  Lait  ', severity: 'preference' });

  assert.deepEqual(next, [exclusion('Lait', 'preference'), exclusion('Porc', 'diet')]);
});

test('un libellé ajouté est enregistré sans espaces de bord', async () => {
  const current = [exclusion('Lait', 'allergy')];

  const next = await applyExclusionChange(current, { kind: 'put', label: '  Porc  ', severity: 'diet' });

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')]);
});

test('un ajout au libellé vide ou blanc rend la liste inchangée', async () => {
  for (const label of ['', '   ']) {
    const current = [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')];

    const next = await applyExclusionChange(current, { kind: 'put', label, severity: 'allergy' });

    assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')], JSON.stringify(label));
  }
});

test('le Profil relit le foyer et applique le changement à la liste relue', () => {
  const profile = source('../../app/(tabs)/profile.tsx');

  assert.ok(profile.includes('api.household('), 'relecture du foyer absente');
  assert.ok(profile.includes('applyExclusionChange('), 'changement d\'exclusion absent');
});
