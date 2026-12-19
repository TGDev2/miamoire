import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// One test per guarantee of the T02 contract; each test name restates its guarantee.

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

function describe(current, change) {
  return `${current.map((e) => `${e.label}/${e.severity}`).join(', ')} + ${change.kind} « ${change.label} »/${change.severity}`;
}

/** Applies `change` to `current` and expects `expected`, naming the case on failure. */
async function expectChange(current, change, expected) {
  const next = await applyExclusionChange(current, change);
  assert.deepEqual(next, expected, `${describe(current, change)} doit rendre ${expected.map((e) => `${e.label}/${e.severity}`).join(', ')}`);
}

/**
 * Type errors of a typed caller of `applyExclusionChange(current, change)`, compiled in
 * memory against exclusions.ts: the guarantee is about the TypeScript module, which
 * profile.tsx calls with types checked.
 */
function typedCallErrors(changeLiteral) {
  const ts = createRequire(import.meta.url)('typescript');
  const file = fileURLToPath(new URL('./__typed_call__.ts', import.meta.url));
  const code = [
    "import { applyExclusionChange } from './exclusions';",
    "import type { DietaryExclusion } from '../api/types';",
    'const current: DietaryExclusion[] = [];',
    `export const next: DietaryExclusion[] = applyExclusionChange(current, ${changeLiteral});`,
  ].join('\n');
  const options = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const same = (name) => name.split('\\').join('/').toLowerCase() === file.split('\\').join('/').toLowerCase();
  const { getSourceFile, fileExists } = host;
  host.getSourceFile = (name, language, ...rest) =>
    same(name) ? ts.createSourceFile(name, code, language) : getSourceFile(name, language, ...rest);
  host.fileExists = (name) => same(name) || fileExists(name);
  const program = ts.createProgram([file], options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

test('add ajoute en fin de liste une exclusion dont le libellé est absent', async () => {
  const errors = typedCallErrors("{ kind: 'add', label: 'Porc', severity: 'diet' }");
  assert.deepEqual(errors, [], `exclusions.ts n'accepte pas le geste { kind: 'add', label, severity } : ${errors.join(' ; ')}`);

  await expectChange([exclusion('Lait', 'allergy')], add('Porc', 'diet'), [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')]);
});

test('add sur un libellé présent garde sa position et la sévérité la plus stricte des deux, sans doublon', async () => {
  const peanutAndPork = () => [exclusion('Arachide', 'allergy'), exclusion('Porc', 'diet')];
  await expectChange(peanutAndPork(), add('Arachide', 'preference'), peanutAndPork());
  await expectChange(peanutAndPork(), add('Arachide', 'diet'), peanutAndPork());
  await expectChange([exclusion('Arachide', 'preference')], add('Arachide', 'allergy'), [exclusion('Arachide', 'allergy')]);
  await expectChange([exclusion('Gluten', 'diet')], add('Gluten', 'preference'), [exclusion('Gluten', 'diet')]);
  await expectChange([exclusion('Gluten', 'preference')], add('Gluten', 'diet'), [exclusion('Gluten', 'diet')]);
});

test('add compare et enregistre le libellé sans espaces de bord, ignore un libellé blanc et ne modifie jamais la liste reçue', async () => {
  await expectChange([exclusion('Arachide', 'allergy')], add('  Arachide  ', 'preference'), [exclusion('Arachide', 'allergy')]);

  for (const label of ['', '   ']) {
    await expectChange(
      [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')],
      add(label, 'allergy'),
      [exclusion('Lait', 'allergy'), exclusion('Porc', 'diet')],
    );
  }

  for (const change of [add('Porc', 'diet'), add('Arachide', 'preference'), add('Lait', 'allergy'), add('   ', 'diet')]) {
    const current = [exclusion('Lait', 'preference'), exclusion('Arachide', 'allergy')];
    const snapshot = structuredClone(current);

    await applyExclusionChange(current, change);

    assert.deepEqual(current, snapshot, `${describe(snapshot, change)} a modifié la liste reçue`);
  }
});

test('le geste explicite put remplace toujours la sévérité, y compris à la baisse, là où add la garde', async () => {
  // The frozen tests of exclusions.test.mjs cover the rest of this guarantee, unchanged.
  await expectChange(
    [exclusion('Arachide', 'allergy')],
    { kind: 'put', label: 'Arachide', severity: 'preference' },
    [exclusion('Arachide', 'preference')],
  );
  // Same list, the add example of the third guarantee: only put lowers the severity.
  await expectChange([exclusion('Arachide', 'allergy')], add('  Arachide  ', 'preference'), [exclusion('Arachide', 'allergy')]);
});

test('exclusionAddNotice rend null hors ajout sur un libellé présent, et dit la sévérité gardée ou durcie', async () => {
  const current = [exclusion('Arachide', 'allergy')];
  const silent = [
    { kind: 'put', label: 'Arachide', severity: 'preference' },
    { kind: 'remove', label: 'Arachide' },
    add('Porc', 'diet'),
    add('', 'allergy'),
    add('   ', 'allergy'),
  ];
  for (const change of silent) {
    assert.equal(await exclusionAddNotice(current, change), null, `${describe(current, change)} ne doit afficher aucun message`);
  }

  assert.equal(
    await exclusionAddNotice([exclusion('Arachide', 'allergy')], add('Arachide', 'preference')),
    '« Arachide » est déjà dans la liste en Allergie stricte : rien n\'a changé.',
  );
  assert.equal(
    await exclusionAddNotice([exclusion('Arachide', 'preference')], add('Arachide', 'allergy')),
    '« Arachide » était déjà dans la liste en Préférence : elle passe en Allergie stricte.',
  );
});

test('exclusionSeverityLabel nomme chaque sévérité', async () => {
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
