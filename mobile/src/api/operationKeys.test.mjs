import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

/** Loaded per test so that each guarantee reports its own failure. */
function operationKeys() {
  return import('./operationKeys.ts');
}

/** Texte d'une source de l'application, relu pour vérifier son câblage. */
function source(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

/** Every `.tsx` file under `mobile/app`, as paths relative to `mobile/`. */
function appScreens() {
  return readdirSync(new URL('../../app/', import.meta.url), { recursive: true })
    .map((entry) => `app/${String(entry).replaceAll('\\', '/')}`)
    .filter((entry) => entry.endsWith('.tsx'));
}

/** A key generator that never repeats itself and counts its calls. */
function counter() {
  let calls = 0;
  const generate = () => `key-${++calls}`;
  return { generate, calls: () => calls };
}

test('la clé est gardée quand le serveur a peut-être écrit : panne, délai, 502, 503, 504', async () => {
  const { keepsOperationKey } = await operationKeys();

  for (const status of [0, 502, 503, 504]) {
    assert.equal(keepsOperationKey({ status }), true, `status ${status}`);
  }
});

test('la clé est gardée sur une réponse illisible, quel que soit son statut', async () => {
  const { keepsOperationKey } = await operationKeys();

  for (const status of [200, 500]) {
    assert.equal(keepsOperationKey({ status, unreadable: true }), true, `status ${status}`);
  }
});

test('la clé est abandonnée sur une réponse tranchée ou un abandon par l\'utilisateur', async () => {
  const { keepsOperationKey } = await operationKeys();

  for (const status of [-1, 400, 401, 404, 409, 422, 500]) {
    assert.equal(keepsOperationKey({ status }), false, `status ${status}`);
  }
});

test('la clé est abandonnée pour une erreur sans statut, null ou undefined', async () => {
  const { keepsOperationKey } = await operationKeys();

  assert.equal(keepsOperationKey(new Error('x')), false);
  assert.equal(keepsOperationKey(null), false);
  assert.equal(keepsOperationKey(undefined), false);
});

test('un même lot garde la même clé tant que rien ne la libère, générée une seule fois', async () => {
  const { createOperationKeys } = await operationKeys();
  const { generate, calls } = counter();
  const keys = createOperationKeys(generate);

  const first = keys.keyFor('a');

  assert.equal(keys.keyFor('a'), first);
  assert.equal(keys.keyFor('a'), first);
  assert.equal(calls(), 1);
});

test('deux lots ont deux clés différentes', async () => {
  const { createOperationKeys } = await operationKeys();
  const keys = createOperationKeys(counter().generate);

  assert.notEqual(keys.keyFor('b'), keys.keyFor('a'));
});

test('après un succès, le lot reçoit une clé neuve', async () => {
  const { createOperationKeys } = await operationKeys();
  const keys = createOperationKeys(counter().generate);
  const first = keys.keyFor('a');

  keys.succeeded('a');

  assert.notEqual(keys.keyFor('a'), first);
});

test('après une annulation, le lot reçoit une clé neuve', async () => {
  const { createOperationKeys } = await operationKeys();
  const keys = createOperationKeys(counter().generate);
  const first = keys.keyFor('a');

  keys.cancelled('a');

  assert.notEqual(keys.keyFor('a'), first);
});

test('après un échec où le serveur a peut-être écrit, le nouvel essai reprend la même clé', async () => {
  const { createOperationKeys } = await operationKeys();

  for (const failure of [{ status: 0 }, { status: 502 }, { status: 200, unreadable: true }]) {
    const keys = createOperationKeys(counter().generate);
    const first = keys.keyFor('a');

    keys.failed('a', failure);

    assert.equal(keys.keyFor('a'), first, JSON.stringify(failure));
  }
});

test('après un échec tranché, le nouvel essai part avec une clé neuve', async () => {
  const { createOperationKeys } = await operationKeys();

  for (const failure of [{ status: 409 }, new Error('x')]) {
    const keys = createOperationKeys(counter().generate);
    const first = keys.keyFor('a');

    keys.failed('a', failure);

    assert.notEqual(keys.keyFor('a'), first, String(failure?.status ?? failure));
  }
});

test('aucun écran ne recopie plus la règle « statut différent de 0 »', () => {
  const screens = appScreens();
  // Witness: the listing really reaches the screens that carried the rule.
  assert.ok(screens.includes('app/(tabs)/index.tsx'), screens.join(', '));
  assert.ok(screens.includes('app/item/[id]/index.tsx'), screens.join(', '));

  const offenders = screens.filter((screen) => {
    const text = source(`../../${screen}`);
    return text.includes('status !== 0') || text.includes('0 !== exception.status');
  });

  assert.deepEqual(offenders, [], 'écrans qui recopient encore la règle');
});

test('le retrait rapide du Stock tient ses clés par lot', () => {
  assert.ok(source('../../app/(tabs)/index.tsx').includes('createOperationKeys('), 'createOperationKeys absent du Stock');
});

test('chaque écran qui écrit avec une clé décide de la garder par la règle partagée', () => {
  const screens = [
    'src/stock/useStockItem.ts',
    'app/set-aside.tsx',
    'app/quick-consume.tsx',
    'app/review.tsx',
    'app/cuts.tsx',
    'app/add.tsx',
    'app/(tabs)/profile.tsx',
  ];

  // Directly, or through the shared store of keys, which holds the same rule.
  const missing = screens.filter((screen) => !/keepsOperationKey\(|createOperationKeys\(/.test(source(`../../${screen}`)));

  assert.deepEqual(missing, [], 'écrans sans règle partagée');
});

test('le client signale une réponse illisible', () => {
  assert.ok(source('./client.ts').includes('unreadable'), 'unreadable absent du client');
});
