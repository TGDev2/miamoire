import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** Loaded per test so that each guarantee reports its own failure. */
async function exported(name) {
  const module = await import('./exclusions.ts');
  assert.equal(typeof module[name], 'function', `exclusions.ts n'exporte pas ${name}`);
  return module[name];
}

async function applyExclusionChange(current, change) {
  return (await exported('applyExclusionChange'))(current, change);
}

async function exclusionAddNotice(current, change) {
  return (await exported('exclusionAddNotice'))(current, change);
}

async function exclusionSeverityLabel(severity) {
  return (await exported('exclusionSeverityLabel'))(severity);
}

/** Texte d'un fichier du dépôt, relu pour vérifier son câblage. */
function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

/** Texte d'une section `## title` du README, jusqu'à la section suivante. */
function readmeSection(title) {
  const lines = source('../../../README.md').split(/\r?\n/);
  const start = lines.indexOf(`## ${title}`);
  assert.notEqual(start, -1, `section « ${title} » introuvable dans le README`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start, -1 === end ? lines.length : end).join('\n');
}

function occurrences(text, fragment) {
  return text.split(fragment).length - 1;
}

function exclusion(label, severity) {
  return { label, severity };
}

function add(label, severity) {
  return { kind: 'add', label, severity };
}

test('un ajout au libellé absent le place en fin de liste', async () => {
  const next = await applyExclusionChange([exclusion('Lait', 'allergy')], add('Porc', 'diet'));

  assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')]);
});

test('un ajout moins strict sur un libellé présent garde la sévérité de la liste, sans doublon', async () => {
  for (const severity of ['preference', 'diet']) {
    const current = [exclusion('Arachide', 'allergy'), exclusion('Porc', 'diet')];

    const next = await applyExclusionChange(current, add('Arachide', severity));

    assert.deepEqual(next, [exclusion('Arachide', 'allergy'), exclusion('Porc', 'diet')], severity);
  }

  const gluten = await applyExclusionChange([exclusion('Gluten', 'diet')], add('Gluten', 'preference'));
  assert.deepEqual(gluten, [exclusion('Gluten', 'diet')]);
});

test('un ajout plus strict sur un libellé présent rend l\'exclusion plus stricte à sa place', async () => {
  const arachide = await applyExclusionChange([exclusion('Arachide', 'preference')], add('Arachide', 'allergy'));
  assert.deepEqual(arachide, [exclusion('Arachide', 'allergy')]);

  const gluten = await applyExclusionChange([exclusion('Gluten', 'preference')], add('Gluten', 'diet'));
  assert.deepEqual(gluten, [exclusion('Gluten', 'diet')]);
});

test('un ajout entouré d\'espaces désigne l\'exclusion de même libellé', async () => {
  const next = await applyExclusionChange([exclusion('Arachide', 'allergy')], add('  Arachide  ', 'preference'));

  assert.deepEqual(next, [exclusion('Arachide', 'allergy')]);
});

test('un ajout au libellé vide ou blanc rend une liste égale', async () => {
  for (const label of ['', '   ']) {
    const current = [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')];

    const next = await applyExclusionChange(current, add(label, 'allergy'));

    assert.deepEqual(next, [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')], JSON.stringify(label));
  }
});

test('un ajout ne modifie jamais la liste reçue', async () => {
  const changes = [
    add('Porc', 'diet'),
    add('Arachide', 'preference'),
    add('Lait', 'allergy'),
    add('  Lait  ', 'diet'),
    add('   ', 'diet'),
  ];

  for (const change of changes) {
    const current = [exclusion('Lait', 'preference'), exclusion('Arachide', 'allergy')];
    const snapshot = structuredClone(current);

    await applyExclusionChange(current, change);

    assert.deepEqual(current, snapshot, JSON.stringify(change));
  }
});

test('le geste explicite put remplace toujours la sévérité, y compris à la baisse', async () => {
  const next = await applyExclusionChange(
    [exclusion('Arachide', 'allergy')],
    { kind: 'put', label: 'Arachide', severity: 'preference' },
  );

  assert.deepEqual(next, [exclusion('Arachide', 'preference')]);
});

test('aucun message pour un put, un remove, un ajout absent ou blanc', async () => {
  const current = [exclusion('Arachide', 'allergy')];
  const changes = [
    { kind: 'put', label: 'Arachide', severity: 'preference' },
    { kind: 'remove', label: 'Arachide' },
    add('Porc', 'diet'),
    add('', 'allergy'),
    add('   ', 'allergy'),
  ];

  for (const change of changes) {
    assert.equal(await exclusionAddNotice(current, change), null, JSON.stringify(change));
  }
});

test('un ajout qui garde la sévérité de la liste le dit', async () => {
  const notice = await exclusionAddNotice([exclusion('Arachide', 'allergy')], add('Arachide', 'preference'));

  assert.equal(notice, '« Arachide » est déjà dans la liste en Allergie stricte : rien n\'a changé.');
});

test('un ajout qui rend l\'exclusion plus stricte le dit', async () => {
  const notice = await exclusionAddNotice([exclusion('Arachide', 'preference')], add('Arachide', 'allergy'));

  assert.equal(notice, '« Arachide » était déjà dans la liste en Préférence : elle passe en Allergie stricte.');
});

test('chaque sévérité a son libellé', async () => {
  assert.equal(await exclusionSeverityLabel('allergy'), 'Allergie stricte');
  assert.equal(await exclusionSeverityLabel('diet'), 'Régime');
  assert.equal(await exclusionSeverityLabel('preference'), 'Préférence');
});

test('le Profil ajoute par add, change la sévérité par put et affiche le message', () => {
  const profile = source('../../app/(tabs)/profile.tsx');

  assert.ok(occurrences(profile, "kind: 'add'") >= 2, 'pastille inactive et saisie libre ne passent pas par add');
  assert.ok(profile.includes("kind: 'put'"), 'le choix de sévérité ne passe plus par put');
  assert.ok(profile.includes('exclusionAddNotice('), 'message d\'ajout non calculé');
  assert.ok(profile.includes('notify('), 'message d\'ajout non affiché');
  assert.ok(profile.includes('api.household('), 'relecture du foyer absente');
  assert.ok(profile.includes('applyExclusionChange('), 'changement d\'exclusion absent');
  assert.doesNotMatch(profile, /function\s+severityLabel\b|\bseverityLabel\s*=/, 'le Profil définit encore severityLabel');
});

test('le README décrit les trois sévérités et la règle de l\'ajout', () => {
  const section = readmeSection('Les exclusions alimentaires sont vérifiées, pas demandées');

  for (const expected of ['Allergie stricte', 'Régime', 'Préférence', 'la plus stricte']) {
    assert.ok(section.includes(expected), `le README ne dit pas « ${expected} »`);
  }
});
