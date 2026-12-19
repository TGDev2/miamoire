import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

/*
 * Tests d'acceptation du bandeau des minuteurs et du mode cuisine en route.
 *
 * Trois modules sont nommés par le contrat (`timerButtonFor`, `trayItems`, `permissionNotice` de
 * `timerTray.ts`) ; leurs champs de retour ne le sont pas : les tests cherchent donc les valeurs
 * attendues (libellé, nom de recette, reste, actions) parmi les valeurs de l'élément rendu, sans
 * deviner un nom de propriété. `toggleStep` et la fonction qui bâtit la source d'une session ne sont
 * pas rattachés à un fichier : ils sont cherchés dans les sources de `src/`.
 *
 * `cookingSessions.ts` importe AsyncStorage, que Node ne sait pas charger : un crochet de chargement
 * le remplace par une Map en mémoire (et tout autre paquet natif par un bouchon neutre).
 */

const NATIVE_HOOKS = String.raw`
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const NATIVE = /^(react|react-native|react-dom|expo|expo-[\w.-]+|@expo\/[\w.-]+|@expo-google-fonts\/[\w.-]+|@react-native[\w.-]*\/[\w.-]+|@react-navigation\/[\w.-]+)(\/.*)?$/;
const PREFIX = 'native-fake:';
const imported = new Map();

function remember(source) {
  const pattern = /import\s+(?!type\s)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const [, clause, specifier] of source.matchAll(pattern)) {
    if (!NATIVE.test(specifier) && specifier !== '@react-native-async-storage/async-storage') continue;
    const names = imported.get(specifier) ?? new Set();
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(name) && !part.trim().startsWith('type ') && name !== 'default') names.add(name);
      }
    }
    imported.set(specifier, names);
  }
}

export async function resolve(specifier, context, next) {
  if (specifier === '@react-native-async-storage/async-storage' || NATIVE.test(specifier)) {
    return { url: PREFIX + specifier, shortCircuit: true };
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier, context.parentURL);
    if (!/\.(m?js|cjs|tsx?|json)$/.test(url.pathname)) {
      const withTs = new URL(url.href + '.ts');
      if (existsSync(fileURLToPath(withTs))) return { url: withTs.href, shortCircuit: true };
    }
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.startsWith(PREFIX)) {
    const specifier = url.slice(PREFIX.length);
    const lines = [
      'const fakes = globalThis.__nativeFakes;',
      'const module = fakes.modules[' + JSON.stringify(specifier) + '] ?? {};',
      'const pick = (name) => (name in module ? module[name] : fakes.stub);',
      'export default module.default ?? fakes.stub;',
      ...[...(imported.get(specifier) ?? [])].map((name) => 'export const ' + name + ' = pick(' + JSON.stringify(name) + ');'),
    ];
    return { format: 'module', source: lines.join('\n'), shortCircuit: true };
  }
  if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
    try {
      remember(readFileSync(fileURLToPath(url), 'utf8'));
    } catch {}
  }
  return next(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(NATIVE_HOOKS)}`, import.meta.url);

const stub = new Proxy(function stub() {}, {
  get: (_target, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : stub),
  apply: () => stub,
  construct: () => stub,
});

const storage = new Map();
const asyncStorage = {
  getItem: async (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: async (key, value) => void storage.set(key, String(value)),
  removeItem: async (key) => void storage.delete(key),
  getAllKeys: async () => [...storage.keys()],
  clear: async () => storage.clear(),
};

globalThis.__nativeFakes = {
  stub,
  modules: { '@react-native-async-storage/async-storage': { default: asyncStorage, ...asyncStorage } },
};

// Les modules sont chargés à la demande : chaque test échoue seul, en nommant le module absent.
const timerTray = () => import('./timerTray.ts');
const recipeSteps = () => import('../recipes/recipeSteps.ts');
const cookingSessions = () => import('../cooking/cookingSessions.ts');

const SRC = new URL('../', import.meta.url);
const MOBILE = new URL('../../', import.meta.url);
const source = (relativeToMobile) => readFileSync(new URL(relativeToMobile, MOBILE), 'utf8');

// --- Utilitaires -------------------------------------------------------------------------------

const MINUTE = 60_000;
const SECOND = 1000;
const NOW = Date.UTC(2099, 0, 1, 12, 0, 0);

/** Espaces insécables et fines : le texte attendu est comparé sans dépendre du type d'espace. */
const norm = (value) => String(value).replace(/[\s  ]+/g, ' ').trim();

/** Les valeurs texte d'un objet rendu, à plat (le contrat ne nomme pas les champs). */
function stringsOf(value, depth = 0) {
  if (typeof value === 'string') return [norm(value)];
  if (depth > 3 || value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap((inner) => stringsOf(inner, depth + 1));
}

const hasString = (item, expected) => stringsOf(item).includes(norm(expected));

function recipeOf(steps, stepDetails) {
  return { recipeName: 'Soupe', steps, ...(stepDetails ? { stepDetails } : {}) };
}

const detail = (minutes, attention = 'passive') => ({ minutes, attention, after: [], equipment: 'none', ovenTemperature: 0 });

/** Un minuteur écrit comme le stockage `timers.v1` le garde (l'interface Timer de timerRules.ts). */
function timer(overrides) {
  return {
    id: `t-${overrides.label}`,
    sessionId: 'cook-1',
    stepIndex: 0,
    recipeName: 'Soupe',
    durationMs: 10 * MINUTE,
    state: 'running',
    endsAt: NOW + 10 * MINUTE,
    remainingMs: 10 * MINUTE,
    ...overrides,
  };
}

/** Le libellé du minuteur qu'un élément du bandeau représente (celui des fixtures qui apparaît dans ses valeurs). */
function labelOf(item, timers) {
  return timers.find((entry) => hasString(item, entry.label))?.label;
}

/** Retire commentaires de bloc et de ligne : un commentaire ne décide de rien. */
function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const hasJsx = (text, tag) => new RegExp(`<${tag}[\\s>/]`).test(code(text));

const importsFrom = (text, name) =>
  new RegExp(String.raw`import\s+[^;]*?\bfrom\s+['"][^'"]*\/${name}(?:\.tsx?)?['"]`).test(code(text));

// --- timerButtonFor ----------------------------------------------------------------------------

test('timerButtonFor rend « 10 min » pour une étape de 10 minutes', async () => {
  const { timerButtonFor } = await timerTray();
  const { readSteps } = await recipeSteps();

  const [step] = readSteps(recipeOf(['Faire cuire les pâtes 10 minutes.'])).steps;
  const button = timerButtonFor(step);

  assert.equal(norm(button.label), '10 min');
  assert.equal(button.durationMs, 10 * MINUTE);
});

test('timerButtonFor rend « 1 h 30 » pour une étape de 90 minutes, lue dans la structure comme dans le texte', async () => {
  const { timerButtonFor } = await timerTray();
  const { readSteps } = await recipeSteps();

  const [fromStructure] = readSteps(recipeOf(['Laisser mijoter doucement.'], [detail(90)])).steps;
  const [fromText] = readSteps(recipeOf(['Enfourner 1 h 30.'])).steps;

  for (const step of [fromStructure, fromText]) {
    const button = timerButtonFor(step);
    assert.equal(norm(button.label), '1 h 30');
    assert.equal(button.durationMs, 90 * MINUTE);
  }
});

test('timerButtonFor prend la borne basse d’une fourchette et garde la fourchette en mention', async () => {
  const { timerButtonFor } = await timerTray();
  const { readSteps } = await recipeSteps();

  const [step] = readSteps(recipeOf(['Saisir la viande 3 à 4 minutes.'])).steps;
  const button = timerButtonFor(step);

  assert.equal(norm(button.label), '3 min');
  assert.equal(button.durationMs, 3 * MINUTE);
  assert.ok(
    stringsOf(button).some((value) => value.includes('3 à 4 min')),
    `la mention « 3 à 4 min » est absente du bouton : ${JSON.stringify(button)}`,
  );
});

test('timerButtonFor rend null pour une étape sans durée', async () => {
  const { timerButtonFor } = await timerTray();
  const { readSteps } = await recipeSteps();

  const steps = readSteps(recipeOf(['Mélanger les ingrédients.', 'Servir bien chaud.'])).steps;
  const withZero = readSteps(recipeOf(['Dresser dans les assiettes.'], [detail(0, 'active')])).steps;

  for (const step of [...steps, ...withZero]) {
    assert.equal(timerButtonFor(step), null);
  }
});

// --- trayItems ---------------------------------------------------------------------------------

test('trayItems rend tous les minuteurs de toutes les recettes, chacun avec son libellé et sa recette', async () => {
  const { trayItems } = await timerTray();
  const timers = [
    timer({ label: 'Oignons', recipeName: 'Soupe', sessionId: 'cook-1' }),
    timer({ label: 'Pâtes', recipeName: 'Gratin', sessionId: 'cook-2', endsAt: NOW + 4 * MINUTE }),
    timer({ label: 'Riz', recipeName: 'Curry', sessionId: 'cook-3', state: 'paused', remainingMs: 2 * MINUTE }),
  ];

  const items = trayItems(timers, NOW);

  assert.equal(items.length, 3);
  for (const entry of timers) {
    const item = items.find((candidate) => hasString(candidate, entry.label));
    assert.ok(item, `le minuteur « ${entry.label} » manque au bandeau`);
    assert.ok(hasString(item, entry.recipeName), `le nom de la recette « ${entry.recipeName} » manque à « ${entry.label} »`);
  }
});

test('trayItems range les terminés (plus ancien d’abord), puis les en cours (échéance), puis les en pause (reste)', async () => {
  const { trayItems } = await timerTray();
  const timers = [
    timer({ label: 'P-long', state: 'paused', remainingMs: 8 * MINUTE }),
    timer({ label: 'R-tard', endsAt: NOW + 9 * MINUTE }),
    timer({ label: 'D-récent', state: 'done', endsAt: NOW - MINUTE, firedAt: NOW - MINUTE, remainingMs: 0 }),
    timer({ label: 'P-court', state: 'paused', remainingMs: 2 * MINUTE }),
    timer({ label: 'R-tôt', endsAt: NOW + 3 * MINUTE }),
    timer({ label: 'D-ancien', state: 'done', endsAt: NOW - 5 * MINUTE, firedAt: NOW - 5 * MINUTE, remainingMs: 0 }),
  ];

  const order = trayItems(timers, NOW).map((item) => labelOf(item, timers));

  assert.deepEqual(order, ['D-ancien', 'D-récent', 'R-tôt', 'R-tard', 'P-court', 'P-long']);
});

test('trayItems départage à égalité par libellé', async () => {
  const { trayItems } = await timerTray();
  const endsAt = NOW + 5 * MINUTE;
  const timers = [
    timer({ label: 'Béchamel', endsAt }),
    timer({ label: 'Aubergines', endsAt }),
    timer({ label: 'Zucchini', state: 'paused', remainingMs: MINUTE }),
    timer({ label: 'Carottes', state: 'paused', remainingMs: MINUTE }),
    timer({ label: 'Yaourt', state: 'done', endsAt: NOW - MINUTE, firedAt: NOW - MINUTE, remainingMs: 0 }),
    timer({ label: 'Citron', state: 'done', endsAt: NOW - MINUTE, firedAt: NOW - MINUTE, remainingMs: 0 }),
  ];

  const order = trayItems(timers, NOW).map((item) => labelOf(item, timers));

  assert.deepEqual(order, ['Citron', 'Yaourt', 'Aubergines', 'Béchamel', 'Carottes', 'Zucchini']);
});

test('trayItems donne le reste au format m:ss, et h:mm:ss au-delà d’une heure', async () => {
  const { trayItems } = await timerTray();
  const timers = [
    timer({ label: 'Court', endsAt: NOW + 65 * SECOND }),
    timer({ label: 'Dizaine', endsAt: NOW + (9 * 60 + 5) * SECOND }),
    timer({ label: 'Presque', endsAt: NOW + (59 * 60 + 59) * SECOND }),
    timer({ label: 'Long', endsAt: NOW + (3600 + 2 * 60 + 5) * SECOND }),
    timer({ label: 'Pause', state: 'paused', remainingMs: 90 * SECOND }),
    timer({ label: 'Fini', state: 'done', endsAt: NOW - SECOND, firedAt: NOW - SECOND, remainingMs: 0 }),
  ];
  const expected = { Court: '1:05', Dizaine: '9:05', Presque: '59:59', Long: '1:02:05', Pause: '1:30', Fini: '0:00' };

  const items = trayItems(timers, NOW);

  for (const [label, remaining] of Object.entries(expected)) {
    const item = items.find((candidate) => hasString(candidate, label));
    assert.ok(item, `le minuteur « ${label} » manque au bandeau`);
    assert.ok(hasString(item, remaining), `« ${label} » devrait afficher ${remaining} : ${JSON.stringify(item)}`);
  }
});

test('trayItems laisse les actions permises par l’état : pause ou reprise, +1 min, arrêt', async () => {
  const { trayItems } = await timerTray();
  const timers = [
    timer({ label: 'EnCours' }),
    timer({ label: 'EnPause', state: 'paused', remainingMs: 3 * MINUTE }),
    timer({ label: 'Termine', state: 'done', endsAt: NOW - MINUTE, firedAt: NOW - MINUTE, remainingMs: 0 }),
  ];
  const PAUSE = /pause/i;
  const RESUME = /reprise|reprendre|resume/i;
  const EXTEND = /\+\s?1|extend|allong|prolong/i;
  const STOP = /arr[êe]t|stop/i;

  // Les actions : le seul champ de l'élément qui soit une liste (le contrat ne nomme pas ce champ).
  const actionsOf = (label) => {
    const item = trayItems(timers, NOW).find((candidate) => hasString(candidate, label));
    assert.ok(item, `le minuteur « ${label} » manque au bandeau`);
    const list = Object.values(item).find(Array.isArray);
    assert.ok(list, `aucune liste d’actions sur l’élément de « ${label} » : ${JSON.stringify(item)}`);
    return JSON.stringify(list);
  };

  const running = actionsOf('EnCours');
  assert.match(running, PAUSE);
  assert.doesNotMatch(running, RESUME);
  assert.match(running, EXTEND);
  assert.match(running, STOP);

  const paused = actionsOf('EnPause');
  assert.match(paused, RESUME);
  assert.match(paused, EXTEND);
  assert.match(paused, STOP);

  const done = actionsOf('Termine');
  assert.doesNotMatch(done, PAUSE);
  assert.doesNotMatch(done, RESUME);
  assert.match(done, EXTEND);
  assert.match(done, STOP);
});

// --- permissionNotice --------------------------------------------------------------------------

test('permissionNotice ne dit rien quand tout est autorisé', async () => {
  const { permissionNotice } = await timerTray();

  assert.equal(permissionNotice({ notifications: 'granted', exactAlarm: true }), null);
});

test('permissionNotice prévient exactement que les minuteurs ne sonneront pas application fermée', async () => {
  const { permissionNotice } = await timerTray();
  const expected = 'Notifications refusées : les minuteurs ne sonneront pas application fermée. Ils restent visibles ici.';

  assert.equal(norm(permissionNotice({ notifications: 'denied', exactAlarm: true })), expected);
  assert.equal(norm(permissionNotice({ notifications: 'denied', exactAlarm: false })), expected);
});

test('permissionNotice prévient d’un retard possible et renvoie aux Réglages quand l’alarme exacte manque', async () => {
  const { permissionNotice } = await timerTray();

  const notice = permissionNotice({ notifications: 'granted', exactAlarm: false });

  assert.equal(typeof notice, 'string');
  assert.ok(notice.includes('en retard'), notice);
  assert.ok(notice.includes('Réglages'), notice);
});

// --- toggleStep et la source d'une session -----------------------------------------------------

/** Les fichiers TypeScript de `src/` (hors tests et composants), chemins relatifs à `src/`. */
function sourceFiles() {
  return readdirSync(SRC, { recursive: true })
    .map(String)
    .filter((path) => /\.ts$/.test(path) && !/\.test\./.test(path) && !/node_modules/.test(path))
    .map((path) => path.replace(/\\/g, '/'));
}

/** Importe un module de `src/` sans laisser une erreur d'import d'un candidat faire échouer la recherche. */
async function tryImport(path) {
  try {
    return await import(new URL(path, SRC).href);
  } catch {
    return null;
  }
}

async function findToggleStep() {
  const holder = sourceFiles().find((path) => /export\s+(?:async\s+)?(?:function|const)\s+toggleStep\b/.test(source(`src/${path}`)));
  assert.ok(holder, 'aucune fonction exportée toggleStep(session, index) dans les sources de mobile/src');
  const module = await import(new URL(holder, SRC).href);
  assert.equal(typeof module.toggleStep, 'function', `${holder} n’exporte pas toggleStep`);
  return module.toggleStep;
}

function sessionFixture(overrides = {}) {
  return {
    id: 'cook-test',
    recipe: { ...recipeOf(['Émincer.', 'Cuire 10 minutes.', 'Servir.']), recipeName: 'Soupe' },
    source: { savedRecipeId: 'saved-1' },
    stepsDone: [0],
    stepStartedAt: { 1: NOW },
    createdAt: NOW,
    ...overrides,
  };
}

const sorted = (list) => [...list].sort((a, b) => a - b);

test('toggleStep coche une étape et la décoche au second appui, sans toucher au reste de la session', async () => {
  const toggleStep = await findToggleStep();
  const session = sessionFixture();
  const before = structuredClone(session);

  const checked = toggleStep(session, 2);
  assert.deepEqual(sorted(checked.stepsDone), [0, 2]);
  assert.deepEqual(checked.recipe, before.recipe);
  assert.deepEqual(checked.source, before.source);
  assert.equal(checked.id, before.id);
  assert.deepEqual(checked.stepStartedAt, before.stepStartedAt);
  assert.equal(checked.createdAt, before.createdAt);

  assert.deepEqual(sorted(toggleStep(checked, 2).stepsDone), [0]);
  assert.deepEqual(sorted(toggleStep(session, 0).stepsDone), []);
  assert.deepEqual(session, before, 'toggleStep ne doit pas modifier la session reçue');
});

test('les étapes cochées sont retrouvées après fermeture de l’application', async () => {
  const toggleStep = await findToggleStep();
  const sessions = await cookingSessions();
  storage.clear();

  const session = sessionFixture({ id: sessions.sessionIdFor(sessionFixture().recipe, { savedRecipeId: 'saved-1' }), stepsDone: [] });
  await sessions.saveSession(session);

  const afterTap = toggleStep(toggleStep(session, 1), 2);
  await sessions.saveSession(afterTap);

  // « Fermeture » : plus rien en mémoire de l'écran, seule la clé cooking.v1 reste.
  const reopened = await sessions.readSession(session.id);
  assert.ok(reopened, 'la session cochée ne se relit pas depuis cooking.v1');
  assert.deepEqual(sorted(reopened.stepsDone), [1, 2]);
});

/**
 * La fonction pure qui bâtit la source d'une session : le contrat ne la nomme pas. Elle reçoit ce que
 * la fiche connaît (`savedId` de saved/[id], `mealPlanEntryId` de meal-plan-entry/[id], rien pour
 * recipe/[index]) — en un objet ou en deux arguments — et rend la `CookingSource` de cookingSessions.ts.
 */
const KNOWN_EXPORTS = new Set(['sessionIdFor', 'newSession', 'parseStoredSessions', 'readSession', 'saveSession', 'openSession']);

const SOURCE_CALLS = {
  object: (savedId, mealPlanEntryId) => [{ savedId, mealPlanEntryId }],
  positional: (savedId, mealPlanEntryId) => [savedId, mealPlanEntryId],
};

/** Appelle sans jamais laisser l'appel d'un candidat lever ni laisser une promesse rejetée sans écouteur. */
function probe(fn, args) {
  try {
    const result = fn(...args);
    if (result && typeof result.then === 'function') {
      result.then(undefined, () => {});
      return undefined;
    }
    return result;
  } catch {
    return undefined;
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function buildsSources(fn, call) {
  const saved = probe(fn, call('saved-1', undefined));
  const planned = probe(fn, call(undefined, 'entry-9'));
  const none = probe(fn, call(undefined, undefined));
  const noneNull = probe(fn, call(null, null));

  return (
    isObject(saved) &&
    saved.savedRecipeId === 'saved-1' &&
    !saved.mealPlanEntryId &&
    isObject(planned) &&
    planned.mealPlanEntryId === 'entry-9' &&
    !planned.savedRecipeId &&
    isObject(none) &&
    !none.savedRecipeId &&
    !none.mealPlanEntryId &&
    isObject(noneNull) &&
    !noneNull.savedRecipeId &&
    !noneNull.mealPlanEntryId
  );
}

test('une fonction pure bâtit la source de la session : savedRecipeId, mealPlanEntryId, ou aucune', async () => {
  const candidates = sourceFiles().filter((path) => /^(cooking|recipes)\//.test(path));
  let found = null;

  for (const path of candidates) {
    const module = await tryImport(path);
    if (!module) continue;
    for (const [name, fn] of Object.entries(module)) {
      if (typeof fn !== 'function' || KNOWN_EXPORTS.has(name) || /^use[A-Z]/.test(name)) continue;
      if (Object.values(SOURCE_CALLS).some((call) => buildsSources(fn, call))) {
        found = `${path}:${name}`;
        break;
      }
    }
    if (found) break;
  }

  assert.ok(
    found,
    'aucune fonction exportée de mobile/src/cooking ou mobile/src/recipes ne bâtit la source d’une session : ' +
      'attendu f({savedId, mealPlanEntryId}) ou f(savedId, mealPlanEntryId) → {savedRecipeId} | {mealPlanEntryId} | {}',
  );
});

// --- Le mode cuisine devient une route ---------------------------------------------------------

test('les détecteurs de source répondent vrai sur ce qui existe déjà (témoin positif)', () => {
  const detail = source('src/recipes/RecipeDetailView.tsx');

  assert.ok(hasJsx(detail, 'Button'), 'hasJsx ne voit pas <Button dans RecipeDetailView.tsx');
  assert.ok(hasJsx(detail, 'ScrollView'), 'hasJsx ne voit pas <ScrollView dans RecipeDetailView.tsx');
  assert.ok(importsFrom(detail, 'CookMode'), 'importsFrom ne voit pas l’import de CookMode dans RecipeDetailView.tsx');
});

test('le bouton « Passer en mode cuisine » ouvre la session et navigue vers /cooking/[sessionId]', () => {
  const detail = code(source('src/recipes/RecipeDetailView.tsx'));

  assert.ok(detail.includes('Passer en mode cuisine'));
  assert.match(detail, /\b(?:openSession|sessionIdFor)\b/, 'RecipeDetailView ne crée ni ne reprend aucune session de cuisine');
  assert.match(
    detail,
    /['"`]\/cooking\/|pathname:\s*['"`]\/cooking\/\[sessionId\]/,
    'RecipeDetailView ne navigue pas vers /cooking/[sessionId]',
  );
});

test('la route /cooking/[sessionId] rend CookMode, importé depuis src/recipes/CookMode', () => {
  const route = source('app/cooking/[sessionId].tsx');

  assert.ok(importsFrom(route, 'CookMode'), 'la route n’importe pas CookMode depuis src/recipes/CookMode');
  assert.ok(hasJsx(route, 'CookMode'), 'la route ne rend pas <CookMode');
  assert.match(code(route), /from\s+['"][^'"]*\/src\/recipes\/CookMode['"]/);
});

test('le mode cuisine garde ses qualités : écran allumé, texte d’au moins 21 px, étape cochée d’un appui', () => {
  const cookMode = code(source('src/recipes/CookMode.tsx'));

  assert.match(cookMode, /\buseKeepAwake\s*\(/, 'CookMode.tsx n’appelle plus useKeepAwake');
  assert.match(cookMode, /accessibilityRole=["']checkbox["']/, 'les étapes ne sont plus des cases à cocher');

  const sizes = [...cookMode.matchAll(/\bfontSize:\s*(\d+)/g)].map((match) => Number(match[1]));
  assert.ok(Math.max(0, ...sizes) >= 21, `aucun texte d’au moins 21 px dans CookMode.tsx (tailles : ${sizes.join(', ')})`);
});

test('le mode cuisine n’est plus une Modal', () => {
  const cookMode = source('src/recipes/CookMode.tsx');

  assert.ok(!hasJsx(cookMode, 'Modal'), 'CookMode.tsx contient encore <Modal');
});
