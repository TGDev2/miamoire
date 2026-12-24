import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

/*
 * Tests d'acceptation des minuteurs : règles, stockage, notifications, routage et sessions de cuisine.
 *
 * Le stockage et les notifications passent par des modules natifs (AsyncStorage, expo-notifications,
 * react-native) que Node ne sait pas charger. Un crochet de chargement les remplace par des doubles en
 * mémoire, posés sur `globalThis.__nativeFakes` : AsyncStorage est une Map, expo-notifications note ce qui est
 * programmé et annulé. Tout autre nom importé d'un paquet natif reçoit un bouchon neutre, pour que le test ne
 * dépende pas des imports que l'implémentation choisit. Le même crochet accepte un import relatif sans
 * extension (`./timerRules`), comme Metro.
 */

const NATIVE_HOOKS = String.raw`
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const NATIVE = /^(react|react-native|react-dom|expo|expo-[\w.-]+|@expo\/[\w.-]+|@expo-google-fonts\/[\w.-]+|@react-native[\w.-]*\/[\w.-]+|@react-navigation\/[\w.-]+)(\/.*)?$/;
const PREFIX = 'native-fake:';

const KNOWN = {
  'expo-notifications': [
    'AndroidImportance', 'AndroidNotificationPriority', 'AndroidNotificationVisibility', 'AndroidAudioUsage',
    'AndroidAudioContentType', 'SchedulableTriggerInputTypes', 'PermissionStatus', 'IosAuthorizationStatus',
    'DEFAULT_ACTION_IDENTIFIER', 'setNotificationHandler', 'setNotificationChannelAsync', 'getNotificationChannelAsync',
    'getNotificationChannelsAsync', 'deleteNotificationChannelAsync', 'getPermissionsAsync', 'requestPermissionsAsync',
    'scheduleNotificationAsync', 'cancelScheduledNotificationAsync', 'cancelAllScheduledNotificationsAsync',
    'getAllScheduledNotificationsAsync', 'dismissNotificationAsync', 'dismissAllNotificationsAsync',
    'getPresentedNotificationsAsync', 'presentNotificationAsync', 'getLastNotificationResponseAsync',
    'getLastNotificationResponse', 'clearLastNotificationResponseAsync', 'clearLastNotificationResponse',
    'useLastNotificationResponse', 'addNotificationResponseReceivedListener', 'addNotificationReceivedListener',
    'removeNotificationSubscription', 'getNextTriggerDateAsync',
  ],
  'react-native': ['Platform', 'AppState', 'Linking', 'NativeModules', 'Alert', 'Vibration', 'PermissionsAndroid'],
};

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
    const names = new Set([...(KNOWN[specifier] ?? []), ...(imported.get(specifier) ?? [])]);
    const lines = [
      'const fakes = globalThis.__nativeFakes;',
      'const module = fakes.modules[' + JSON.stringify(specifier) + '] ?? {};',
      'const pick = (name) => (name in module ? module[name] : fakes.stub);',
      'export default module.default ?? fakes.stub;',
      ...[...names].map((name) => 'export const ' + name + ' = pick(' + JSON.stringify(name) + ');'),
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

// --- Les doubles des modules natifs ------------------------------------------------------------

const stub = new Proxy(function stub() {}, {
  get: (_target, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : stub),
  apply: () => stub,
  construct: () => stub,
});

const storage = new Map();
const storageCalls = [];
const notifications = { scheduled: [], cancelled: [], cancelAllCalls: 0, channels: [] };

const asyncStorage = {
  async getItem(key) {
    storageCalls.push(['getItem', key]);
    return storage.has(key) ? storage.get(key) : null;
  },
  async setItem(key, value) {
    storageCalls.push(['setItem', key]);
    storage.set(key, String(value));
  },
  async removeItem(key) {
    storageCalls.push(['removeItem', key]);
    storage.delete(key);
  },
  async mergeItem(key, value) {
    storageCalls.push(['mergeItem', key]);
    storage.set(key, value);
  },
  async getAllKeys() {
    return [...storage.keys()];
  },
  async multiGet(keys) {
    return keys.map((key) => [key, storage.has(key) ? storage.get(key) : null]);
  },
  async multiSet(pairs) {
    for (const [key, value] of pairs) storage.set(key, String(value));
  },
  async multiRemove(keys) {
    for (const key of keys) storage.delete(key);
  },
  async clear() {
    storage.clear();
  },
};

const granted = { granted: true, status: 'granted', canAskAgain: true, expires: 'never', android: { importance: 4 } };

const expoNotifications = {
  // Valeurs relevées dans node_modules/expo-notifications (SDK 57), Notifications.types.d.ts.
  SchedulableTriggerInputTypes: {
    CALENDAR: 'calendar',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
  AndroidImportance: { UNKNOWN: 0, UNSPECIFIED: 1, NONE: 2, MIN: 3, LOW: 4, DEFAULT: 5, HIGH: 6, MAX: 7 },
  AndroidNotificationVisibility: { UNKNOWN: 0, PUBLIC: 1, PRIVATE: 2, SECRET: 3 },
  AndroidNotificationPriority: { MIN: 'min', LOW: 'low', DEFAULT: 'default', HIGH: 'high', MAX: 'max' },
  PermissionStatus: { GRANTED: 'granted', UNDETERMINED: 'undetermined', DENIED: 'denied' },
  AndroidAudioUsage: { ALARM: 4, NOTIFICATION: 5 },
  AndroidAudioContentType: { SONIFICATION: 4 },
  async deleteNotificationChannelAsync(id) {
    notifications.channels = notifications.channels.filter((channel) => channel.id !== id);
  },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationHandler: () => {},
  async setNotificationChannelAsync(id, channel) {
    notifications.channels.push({ id, ...channel });
    return { id, ...channel };
  },
  getPermissionsAsync: async () => granted,
  requestPermissionsAsync: async () => granted,
  async getAllScheduledNotificationsAsync() {
    return notifications.scheduled.map((request) => ({ ...request }));
  },
  async scheduleNotificationAsync(request) {
    const identifier = request.identifier ?? `generated:${notifications.scheduled.length}`;
    notifications.scheduled = notifications.scheduled.filter((entry) => entry.identifier !== identifier);
    notifications.scheduled.push({ ...request, identifier });
    return identifier;
  },
  async cancelScheduledNotificationAsync(identifier) {
    notifications.cancelled.push(identifier);
    notifications.scheduled = notifications.scheduled.filter((entry) => entry.identifier !== identifier);
  },
  async cancelAllScheduledNotificationsAsync() {
    notifications.cancelAllCalls += 1;
    notifications.scheduled = [];
  },
  dismissNotificationAsync: async () => {},
  dismissAllNotificationsAsync: async () => {},
  getPresentedNotificationsAsync: async () => [],
  getLastNotificationResponseAsync: async () => null,
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  addNotificationReceivedListener: () => ({ remove() {} }),
};

const reactNative = {
  Platform: { OS: 'android', Version: 36, select: (choices) => choices.android ?? choices.native ?? choices.default },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
};

globalThis.__nativeFakes = {
  stub,
  modules: {
    '@react-native-async-storage/async-storage': { default: asyncStorage, ...asyncStorage },
    'expo-notifications': expoNotifications,
    'react-native': reactNative,
  },
};

register(`data:text/javascript,${encodeURIComponent(NATIVE_HOOKS)}`, import.meta.url);

// Les modules sont chargés à la demande : chaque test échoue seul, en nommant le module absent.
const timerRules = () => import('./timerRules.ts');
const timerStore = () => import('./timerStore.ts');
const timerNotifications = () => import('./timerNotifications.ts');
const routing = () => import('../notifications/routing.ts');
const expiry = () => import('../notifications/expiry.ts');
const cookingSessions = () => import('../cooking/cookingSessions.ts');

const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

// --- Utilitaires -------------------------------------------------------------------------------

/** Un instant lointain : aucune implémentation qui regarderait l'horloge réelle ne verrait ces minuteurs finis. */
const T0 = Date.UTC(2099, 0, 1, 12, 0, 0);
const MINUTE = 60_000;

const LONG_STEP =
  'Faire revenir les oignons émincés dans le beurre jusqu’à ce qu’ils soient bien dorés, environ 10 minutes.';

function start(rules, overrides = {}, now = T0) {
  return rules.startTimer(
    {
      sessionId: 'session-1',
      stepIndex: 2,
      stepText: LONG_STEP,
      recipeName: 'Soupe à l’oignon',
      durationMs: 10 * MINUTE,
      ...overrides,
    },
    now,
  );
}

const byId = (list, id) => list.find((timer) => timer.id === id);
const sortById = (list) => [...list].sort((a, b) => String(a.id).localeCompare(String(b.id)));

/**
 * Les fonctions exportées d'un module, sauf les hooks React (`useX`), qu'on ne peut appeler hors d'un rendu.
 * Le contrat ne nomme pas les fonctions de lecture, d'écriture ni d'annulation : on les reconnaît à ce qu'elles font.
 */
function functionsOf(module, except = []) {
  return Object.entries(module).filter(
    ([name, value]) => typeof value === 'function' && !/^use[A-Z]/.test(name) && !except.includes(name),
  );
}

/** Appelle une fonction en ignorant ce qu'elle lève et en ne l'attendant pas plus de deux secondes. */
async function attempt(fn, ...args) {
  try {
    const result = fn(...args);
    if (result && typeof result.then === 'function') {
      return await Promise.race([result, new Promise((resolve) => setTimeout(() => resolve(undefined), 2000))]);
    }
    return result;
  } catch {
    return undefined;
  }
}

function resetStorage(entries = []) {
  storage.clear();
  for (const [key, value] of entries) storage.set(key, value);
}

// --- startTimer et remainingMs -----------------------------------------------------------------

test('startTimer rend un minuteur en cours dont l’échéance est now + durationMs', async () => {
  const rules = await timerRules();

  const timer = start(rules);

  assert.equal(timer.state, 'running');
  assert.equal(timer.endsAt, T0 + 10 * MINUTE);
});

test('le libellé est tiré du texte de l’étape, coupé sur un mot, en 40 caractères au plus', async () => {
  const rules = await timerRules();

  for (const stepText of [LONG_STEP, 'Cuire les pâtes 10 minutes.', 'Enfourner']) {
    const { label } = start(rules, { stepText });

    assert.equal(typeof label, 'string');
    assert.ok(label.length <= 40, `libellé trop long (${label.length}) : « ${label} »`);

    const core = label.replace(/(\s*(…|\.\.\.))+$/u, '').replace(/[\s.,;:!?]+$/u, '');
    assert.ok(core.length > 0, `libellé vide pour « ${stepText} »`);
    assert.ok(
      stepText.toLowerCase().startsWith(core.toLowerCase()),
      `« ${label} » n’est pas le début du texte « ${stepText} »`,
    );
    const next = stepText.charAt(core.length);
    assert.ok(next === '' || /[\s.,;:!?…]/u.test(next), `« ${label} » coupe un mot de « ${stepText} »`);
  }
});

test('le libellé n’est jamais « Minuteur » suivi d’un numéro', async () => {
  const rules = await timerRules();

  const labels = [
    start(rules, { stepIndex: 0 }).label,
    start(rules, { stepIndex: 1, stepText: 'Cuire les pâtes 10 minutes.' }, T0 + 1000).label,
    start(rules, { stepIndex: 3, stepText: '' }, T0 + 2000).label,
    start(rules, { stepIndex: 4, stepText: '   ' }, T0 + 3000).label,
  ];

  for (const label of labels) {
    assert.doesNotMatch(String(label), /minuteur\s*(n°|no|#)?\s*\d/iu);
    assert.ok(String(label).length <= 40, `libellé trop long : « ${label} »`);
  }
});

test('remainingMs vaut max(0, endsAt - now)', async () => {
  const rules = await timerRules();
  const timer = start(rules);

  assert.equal(rules.remainingMs(timer, T0), 10 * MINUTE);
  assert.equal(rules.remainingMs(timer, T0 + 4 * MINUTE), 6 * MINUTE);
  assert.equal(rules.remainingMs(timer, T0 + 10 * MINUTE), 0);
  assert.equal(rules.remainingMs(timer, T0 + 3 * 60 * MINUTE), 0);
});

// --- Pause, reprise, allongement, arrêt --------------------------------------------------------

test('pauseTimer fige le temps restant et passe le minuteur en pause', async () => {
  const rules = await timerRules();

  const paused = rules.pauseTimer(start(rules), T0 + 3 * MINUTE);

  assert.equal(paused.state, 'paused');
  assert.equal(paused.remainingMs, 7 * MINUTE);
});

test('resumeTimer repart avec endsAt = now + remainingMs', async () => {
  const rules = await timerRules();
  const paused = rules.pauseTimer(start(rules), T0 + 3 * MINUTE);

  const resumed = rules.resumeTimer(paused, T0 + 20 * MINUTE);

  assert.equal(resumed.state, 'running');
  assert.equal(resumed.endsAt, T0 + 20 * MINUTE + 7 * MINUTE);
});

test('extendTimer ajoute la durée à l’échéance d’un minuteur en cours', async () => {
  const rules = await timerRules();
  const timer = start(rules);

  const extended = rules.extendTimer(timer, MINUTE, T0 + 2 * MINUTE);

  assert.equal(extended.state, 'running');
  assert.equal(extended.endsAt, timer.endsAt + MINUTE);
});

test('extendTimer ajoute la durée à l’échéance d’un minuteur en pause, qui reste en pause', async () => {
  const rules = await timerRules();
  const paused = rules.pauseTimer(start(rules), T0 + 3 * MINUTE);

  const extended = rules.extendTimer(paused, MINUTE, T0 + 5 * MINUTE);

  assert.equal(extended.state, 'paused');
  const resumed = rules.resumeTimer(extended, T0 + 30 * MINUTE);
  assert.equal(resumed.endsAt, T0 + 30 * MINUTE + 7 * MINUTE + MINUTE);
});

test('extendTimer relance un minuteur terminé pour la durée ajoutée, à partir de now', async () => {
  const rules = await timerRules();
  const [done] = rules.settleTimers([start(rules)], T0 + 15 * MINUTE);
  assert.equal(done.state, 'done');

  const relaunched = rules.extendTimer(done, MINUTE, T0 + 40 * MINUTE);

  assert.equal(relaunched.state, 'running');
  assert.equal(relaunched.endsAt, T0 + 40 * MINUTE + MINUTE);
});

test('stopTimer retire le minuteur de la liste et garde les autres', async () => {
  const rules = await timerRules();
  const first = start(rules, { stepIndex: 1 });
  const second = start(rules, { stepIndex: 2 }, T0 + 1000);
  assert.notEqual(first.id, second.id);

  // Le contrat ne dit pas si l'arrêt désigne le minuteur par son identifiant ou par lui-même : les deux sont admis.
  const candidates = [rules.stopTimer([first, second], first.id), rules.stopTimer([first, second], first)];
  const kept = candidates.find((result) => Array.isArray(result) && !byId(result, first.id));

  assert.ok(kept, 'stopTimer(timers, id ou minuteur) doit rendre la liste sans ce minuteur');
  assert.deepEqual(kept, [second]);
});

// --- settleTimers ------------------------------------------------------------------------------

test('settleTimers passe à done, avec firedAt = endsAt, un minuteur en cours dont l’échéance est passée', async () => {
  const rules = await timerRules();
  const soon = start(rules, { stepIndex: 1, durationMs: 10 * MINUTE });
  const later = start(rules, { stepIndex: 2, durationMs: 60 * MINUTE }, T0 + 1000);

  const settled = rules.settleTimers([soon, later], T0 + 12 * MINUTE);

  assert.equal(byId(settled, soon.id).state, 'done');
  assert.equal(byId(settled, soon.id).firedAt, soon.endsAt);
  assert.deepEqual(byId(settled, later.id), later);
});

test('settleTimers date la fin à l’échéance même quand l’application était fermée pendant des heures', async () => {
  const rules = await timerRules();
  const soon = start(rules, { stepIndex: 1, durationMs: 10 * MINUTE });
  const later = start(rules, { stepIndex: 2, durationMs: 60 * MINUTE }, T0 + 1000);

  const settled = rules.settleTimers([soon, later], T0 + 5 * 60 * MINUTE);

  assert.equal(byId(settled, soon.id).state, 'done');
  assert.equal(byId(settled, soon.id).firedAt, soon.endsAt);
  assert.equal(byId(settled, later.id).state, 'done');
  assert.equal(byId(settled, later.id).firedAt, later.endsAt);
});

test('settleTimers ne change pas un minuteur en pause, même quand son ancienne échéance est passée', async () => {
  const rules = await timerRules();
  const paused = rules.pauseTimer(start(rules), T0 + 3 * MINUTE);

  const settled = rules.settleTimers([paused], T0 + 5 * 60 * MINUTE);

  assert.deepEqual(byId(settled, paused.id), paused);
});

test('settleTimers ne regarde que endsAt et now, jamais la durée ni un décompte', async () => {
  const rules = await timerRules();
  const timer = start(rules);
  const misleading = { ...timer, durationMs: 1, remainingMs: 999 * MINUTE };

  const before = rules.settleTimers([misleading], timer.endsAt - 1000);
  const after = rules.settleTimers([misleading], timer.endsAt + 1000);

  assert.equal(byId(before, timer.id).state, 'running');
  assert.equal(byId(after, timer.id).state, 'done');
  assert.equal(byId(after, timer.id).firedAt, timer.endsAt);
});

// --- timerStore : persistance sous timers.v1 ---------------------------------------------------

/** Deux minuteurs valides, tels que les règles les produisent : un en cours, un en pause. */
async function storedFixture() {
  const rules = await timerRules();
  const running = start(rules, { stepIndex: 1 });
  const paused = rules.pauseTimer(start(rules, { stepIndex: 3, stepText: 'Laisser mijoter' }, T0 + 1000), T0 + MINUTE);
  return [running, paused];
}

/** La fonction de timerStore.ts qui enregistre une liste de minuteurs (ou chacun d'eux) sous `timers.v1`. */
async function saveWithStore(store, timers) {
  for (const [, fn] of functionsOf(store)) {
    resetStorage();
    await attempt(fn, timers);
    const raw = storage.get('timers.v1');
    if (raw && timers.every((timer) => raw.includes(JSON.stringify(timer.id)))) return raw;

    resetStorage();
    for (const timer of timers) await attempt(fn, timer);
    const one = storage.get('timers.v1');
    if (one && timers.every((timer) => one.includes(JSON.stringify(timer.id)))) return one;
  }
  return undefined;
}

/** La fonction de timerStore.ts qui relit la liste depuis le stockage : celle qui rend un tableau, sans argument. */
async function readWithStore(store, raw, expectedIds) {
  const results = [];
  for (const [, fn] of functionsOf(store)) {
    resetStorage([['timers.v1', raw]]);
    const result = await attempt(fn);
    if (Array.isArray(result)) results.push(result);
  }
  return (
    results.find((list) => expectedIds.every((id) => byId(list, id))) ??
    results.find((list) => list.length === expectedIds.length) ??
    results[0]
  );
}

/** Le texte enregistré, avec des entrées invalides glissées dans la liste à côté des valides. */
function withInvalidEntries(raw, valid) {
  const sentinel = '"__not_finite__"';
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : Object.values(parsed).find(Array.isArray);
  assert.ok(Array.isArray(list), `liste de minuteurs introuvable dans ${raw}`);

  const [first] = valid;
  const { id: _missing, ...withoutId } = first;
  const { endsAt: _endsAt, ...withoutEndsAt } = first;
  list.splice(
    1,
    0,
    { ...withoutId },
    { ...withoutEndsAt, id: 'sans-echeance' },
    { ...first, id: 'etat-inconnu', state: 'frozen' },
    { ...first, id: 'echeance-infinie', endsAt: '__not_finite__' },
    { ...first, id: 'duree-infinie', durationMs: '__not_finite__' },
    'pas un minuteur',
    null,
  );
  return JSON.stringify(parsed).replaceAll(sentinel, '1e999');
}

test('timerStore enregistre les minuteurs sous la clé AsyncStorage timers.v1 et les relit', async () => {
  const store = await timerStore();
  const timers = await storedFixture();

  const raw = await saveWithStore(store, timers);
  assert.ok(raw, 'aucune fonction de timerStore.ts n’enregistre les minuteurs sous la clé timers.v1');

  const read = await readWithStore(store, raw, timers.map((timer) => timer.id));
  assert.ok(read, 'aucune fonction de timerStore.ts ne relit timers.v1 en rendant une liste');
  assert.deepEqual(sortById(read), sortById(timers));
});

test('timerStore écarte à la relecture les entrées invalides sans perdre les autres', async () => {
  const store = await timerStore();
  const timers = await storedFixture();
  const raw = await saveWithStore(store, timers);
  assert.ok(raw, 'aucune fonction de timerStore.ts n’enregistre les minuteurs sous la clé timers.v1');

  const read = await readWithStore(store, withInvalidEntries(raw, timers), timers.map((timer) => timer.id));

  assert.ok(Array.isArray(read), 'aucune fonction de timerStore.ts ne relit timers.v1 en rendant une liste');
  assert.deepEqual(sortById(read), sortById(timers));
});

test('timerStore rend une liste vide pour un JSON illisible', async () => {
  const store = await timerStore();
  const timers = await storedFixture();
  const raw = await saveWithStore(store, timers);
  assert.ok(raw, 'aucune fonction de timerStore.ts n’enregistre les minuteurs sous la clé timers.v1');
  assert.ok(await readWithStore(store, raw, timers.map((timer) => timer.id)), 'aucune lecture de timers.v1');

  const read = await readWithStore(store, '{"timers": [ illisible', []);

  assert.deepEqual(read, []);
});

test('la lecture et la validation du stockage sont une fonction pure', async () => {
  const [rules, store] = [await timerRules(), await timerStore()];
  const timers = await storedFixture();
  const raw = await saveWithStore(store, timers);
  assert.ok(raw, 'aucune fonction de timerStore.ts n’enregistre les minuteurs sous la clé timers.v1');
  const mixed = withInvalidEntries(raw, timers);

  // Une fonction synchrone de timerStore.ts ou de timerRules.ts qui, sans toucher au stockage, relit le texte
  // enregistré (ou sa valeur JSON) en n'en gardant que les minuteurs valides.
  let pure;
  for (const module of [store, rules]) {
    for (const [name, fn] of functionsOf(module)) {
      for (const input of [mixed, JSON.parse(mixed)]) {
        resetStorage();
        storageCalls.length = 0;
        const result = await attempt(fn, input);
        if (
          Array.isArray(result) &&
          storageCalls.length === 0 &&
          JSON.stringify(sortById(result)) === JSON.stringify(sortById(timers))
        ) {
          pure ??= { name, fn, takesText: input === mixed };
        }
      }
    }
  }

  assert.ok(pure, 'aucune fonction pure ne relit timers.v1 en écartant les entrées invalides');
  if (pure.takesText) assert.deepEqual(pure.fn('{"timers": [ illisible'), []);
});

// --- Notifications de minuteur -----------------------------------------------------------------

/** La requête de notification : le contrat la veut pure ; elle vit dans timerNotifications.ts ou timerRules.ts. */
async function notificationRequestFn() {
  const notificationsModule = await timerNotifications();
  if (typeof notificationsModule.timerNotificationRequest === 'function') return notificationsModule.timerNotificationRequest;
  const rules = await timerRules();
  return rules.timerNotificationRequest;
}

test('timerNotificationRequest rend l’identifiant timer:<id>, le libellé en titre et la recette dans le corps', async () => {
  const rules = await timerRules();
  const timerNotificationRequest = await notificationRequestFn();
  const timer = start(rules, { recipeName: 'Soupe à l’oignon' });

  const request = timerNotificationRequest(timer);

  assert.equal(request.identifier, `timer:${timer.id}`);
  assert.equal(request.content.title, timer.label);
  assert.match(request.content.body, /Soupe à l’oignon/u);
});

test('timerNotificationRequest active le son et porte kind, timerId, sessionId et step', async () => {
  const rules = await timerRules();
  const timerNotificationRequest = await notificationRequestFn();
  const timer = start(rules, { sessionId: 'session-42', stepIndex: 3 });

  const { content } = timerNotificationRequest(timer);

  assert.ok(content.sound === true || (typeof content.sound === 'string' && content.sound.length > 0), 'son désactivé');
  assert.equal(content.data.kind, 'timer');
  assert.equal(content.data.timerId, timer.id);
  assert.equal(content.data.sessionId, 'session-42');
  assert.equal(content.data.step, 3);
});

test('timerNotificationRequest programme un déclencheur de type date à endsAt sur le canal des minuteurs', async () => {
  const rules = await timerRules();
  const timerNotificationRequest = await notificationRequestFn();
  const timer = start(rules);

  const { trigger } = timerNotificationRequest(timer);

  assert.equal(trigger.type, 'date');
  assert.equal(new Date(trigger.date).getTime(), timer.endsAt);
  assert.equal(trigger.channelId, 'kitchen-timer');
});

test('le canal des minuteurs sonne comme une alarme, et remplace celui qui se taisait en vibreur', async () => {
  const { ensureTimerChannel } = await timerNotifications();
  notifications.channels = [{ id: 'timer' }];

  await ensureTimerChannel();

  assert.deepEqual(notifications.channels.map(({ id }) => id), ['kitchen-timer']);
  assert.equal(notifications.channels[0].audioAttributes.usage, 4);
});

test('les fonctions d’annulation des minuteurs ne visent que des identifiants timer:', async () => {
  const rules = await timerRules();
  const notificationsModule = await timerNotifications();
  const timer = start(rules);
  const paused = rules.pauseTimer(timer, T0 + MINUTE);

  notifications.cancelled.length = 0;
  notifications.cancelAllCalls = 0;
  for (const [, fn] of functionsOf(notificationsModule, ['timerNotificationRequest'])) {
    for (const args of [[timer], [paused], [[timer]], [timer.id], [timer, paused], [[timer], T0]]) {
      notifications.scheduled = [
        { identifier: 'expiry:item-1', content: { title: 'Lait', data: { stockItemId: 'item-1' } }, trigger: null },
        { identifier: `timer:${timer.id}`, content: { title: timer.label }, trigger: null },
        { identifier: 'autre:1', content: { title: 'Autre' }, trigger: null },
      ];
      await attempt(fn, ...args);
    }
  }

  assert.ok(notifications.cancelled.length > 0, 'aucune fonction de timerNotifications.ts n’annule de notification');
  for (const identifier of notifications.cancelled) {
    assert.ok(String(identifier).startsWith('timer:'), `annulation hors des minuteurs : ${identifier}`);
  }
  assert.equal(notifications.cancelAllCalls, 0, 'cancelAllScheduledNotificationsAsync efface aussi la péremption');
});

// --- Séparation d'avec les alertes de péremption -----------------------------------------------

test('expiry.ts garde son canal expiry, son préfixe expiry: et une annulation filtrée par ce préfixe', () => {
  const expirySource = source('../notifications/expiry.ts');

  assert.match(expirySource, /const CHANNEL_ID = 'expiry';/);
  assert.match(expirySource, /const PREFIX = 'expiry:';/);
  assert.match(expirySource, /\.filter\(\(entry\) => entry\.identifier\.startsWith\(PREFIX\)\)/);
  assert.doesNotMatch(expirySource, /cancelAllScheduledNotificationsAsync/);
});

test('l’annulation des alertes de péremption ne vise que les identifiants expiry:', async () => {
  const { clearExpiryNotifications } = await expiry();
  notifications.cancelled.length = 0;
  notifications.cancelAllCalls = 0;
  notifications.scheduled = [
    { identifier: 'expiry:item-1', content: { title: 'Lait' }, trigger: null },
    { identifier: 'timer:t-1', content: { title: 'Cuire les pâtes' }, trigger: null },
  ];

  await clearExpiryNotifications();

  assert.deepEqual(notifications.cancelled, ['expiry:item-1']);
  assert.equal(notifications.cancelAllCalls, 0);
});

test('les fichiers .ts de src/timers ne parlent ni d’expiry ni de cancelAllScheduledNotificationsAsync', () => {
  const directory = new URL('./', import.meta.url);
  const files = readdirSync(directory).filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name));

  for (const expected of ['timerRules.ts', 'timerStore.ts', 'timerNotifications.ts']) {
    assert.ok(files.includes(expected), `${expected} est absent de src/timers`);
  }
  for (const name of files) {
    const text = readFileSync(new URL(name, directory), 'utf8');
    assert.doesNotMatch(text, /expiry/i, `${name} mentionne expiry`);
    assert.doesNotMatch(text, /cancelAllScheduledNotificationsAsync/, `${name} annule toutes les notifications`);
  }
});

// --- Routage et présentation des notifications -------------------------------------------------

test('routeForNotification ouvre l’étape de la session pour un minuteur', async () => {
  const { routeForNotification } = await routing();

  assert.equal(
    routeForNotification({ kind: 'timer', timerId: 't-1', sessionId: 'session-42', step: 3 }),
    '/cooking/session-42?step=3',
  );
});

test('routeForNotification garde l’ouverture de l’aliment pour une alerte de péremption, null sinon', async () => {
  const { routeForNotification } = await routing();

  assert.equal(routeForNotification({ stockItemId: 'item-7' }), '/item/item-7');
  assert.equal(routeForNotification({}), null);
  assert.equal(routeForNotification(undefined), null);
  assert.equal(routeForNotification(null), null);
  assert.equal(routeForNotification({ kind: 'autre' }), null);
});

test('presentationFor joue le son au premier plan pour un minuteur, pas pour une alerte de péremption', async () => {
  const { presentationFor } = await routing();

  assert.equal(
    presentationFor({ kind: 'timer', timerId: 't-1', sessionId: 'session-42', step: 3 }).shouldPlaySound,
    true,
  );
  assert.equal(presentationFor({ stockItemId: 'item-7' }).shouldPlaySound, false);
});

// --- Permissions Android -----------------------------------------------------------------------

test('app.json ajoute seulement une ou des permissions d’alarme exacte à CAMERA et RECORD_AUDIO', () => {
  const app = JSON.parse(source('../../app.json'));
  const permissions = app.expo.android.permissions.map((name) => name.replace(/^android\.permission\./, ''));
  const exact = permissions.filter((name) => name !== 'CAMERA' && name !== 'RECORD_AUDIO');

  assert.ok(permissions.includes('CAMERA'), 'CAMERA a disparu');
  assert.ok(permissions.includes('RECORD_AUDIO'), 'RECORD_AUDIO a disparu');
  assert.ok(exact.length > 0, 'aucune permission d’alarme exacte n’est déclarée');
  for (const name of exact) {
    assert.ok(['USE_EXACT_ALARM', 'SCHEDULE_EXACT_ALARM'].includes(name), `permission ajoutée hors alarme exacte : ${name}`);
  }
  assert.equal(new Set(permissions).size, permissions.length, 'permission déclarée deux fois');
});

// --- Sessions de cuisine -----------------------------------------------------------------------

const RECIPE = {
  recipeName: 'Soupe à l’oignon',
  feasibility: 'ready',
  servings: 2,
  preparationTime: 45,
  summary: 'Une soupe simple.',
  includesSideDish: false,
  utensils: ['casserole'],
  ingredientsFromInventory: [{ key: 'oignon', label: 'Oignon', quantity: 3, unit: 'piece', essential: true }],
  missingIngredients: [],
  substitutions: [],
  steps: ['Émincer les oignons.', LONG_STEP, 'Mouiller avec le bouillon et laisser mijoter 20 minutes.'],
  stepDetails: [
    { minutes: 5, attention: 'active', after: [], equipment: 'none', ovenTemperature: 0 },
    { minutes: 10, attention: 'active', after: [1], equipment: 'none', ovenTemperature: 0 },
    { minutes: 20, attention: 'passive', after: [2], equipment: 'none', ovenTemperature: 0 },
  ],
  spices: [],
  stockConsumptionProposal: [{ key: 'oignon', label: 'Oignon', quantity: 3, unit: 'piece' }],
  plan: { status: 'ready', reason: null, lines: [], checkedExclusions: [], evaluatedAt: '2099-01-01T12:00:00+00:00' },
};

function sessionFixture(module, source = { savedRecipeId: 'saved-1' }) {
  return {
    id: module.sessionIdFor(structuredClone(RECIPE), structuredClone(source)),
    recipe: structuredClone(RECIPE),
    source,
    // Étapes cochées par leur position ; heure réelle de début des étapes commencées, par position.
    stepsDone: [0],
    stepStartedAt: { 1: T0 + MINUTE },
    createdAt: T0,
  };
}

test('sessionIdFor rend le même identifiant pour la même recette et la même source', async () => {
  const sessions = await cookingSessions();

  const first = sessions.sessionIdFor(structuredClone(RECIPE), { savedRecipeId: 'saved-1' });
  const second = sessions.sessionIdFor(structuredClone(RECIPE), { savedRecipeId: 'saved-1' });
  const fromPlan = sessions.sessionIdFor(structuredClone(RECIPE), { mealPlanEntryId: 'entry-9' });

  assert.equal(typeof first, 'string');
  assert.ok(first.length > 0);
  assert.equal(second, first);
  assert.equal(sessions.sessionIdFor(structuredClone(RECIPE), { mealPlanEntryId: 'entry-9' }), fromPlan);
});

test('une session de cuisine s’enregistre sous cooking.v1 et se relit à l’identique', async () => {
  const sessions = await cookingSessions();

  for (const source of [{ savedRecipeId: 'saved-1' }, { mealPlanEntryId: 'entry-9' }, {}]) {
    const session = sessionFixture(sessions, source);

    // La fonction d'enregistrement : celle qui, appelée avec la session, l'écrit sous cooking.v1.
    let saved;
    for (const [, fn] of functionsOf(sessions, ['sessionIdFor'])) {
      resetStorage();
      await attempt(fn, structuredClone(session));
      const raw = storage.get('cooking.v1');
      if (raw && raw.includes(JSON.stringify(session.id))) {
        saved = raw;
        break;
      }
    }
    assert.ok(saved, `aucune fonction de cookingSessions.ts n’enregistre la session ${JSON.stringify(source)} sous cooking.v1`);

    // La fonction de lecture : celle qui, appelée avec l'identifiant, rend la session.
    let read;
    for (const [, fn] of functionsOf(sessions, ['sessionIdFor'])) {
      resetStorage([['cooking.v1', saved]]);
      const result = await attempt(fn, session.id);
      const found = Array.isArray(result) ? result.find((entry) => entry?.id === session.id) : result;
      if (found && typeof found === 'object' && found.id === session.id) {
        read = found;
        break;
      }
    }
    assert.ok(read, `aucune fonction de cookingSessions.ts ne relit la session ${session.id}`);
    assert.deepEqual(read, session);
  }
});

test('la bibliothèque corrigée dit à Android 16 que le minuteur est une alarme', () => {
  const { version } = JSON.parse(readFileSync(new URL('../../node_modules/expo-notifications/package.json', import.meta.url), 'utf8'));
  const patch = readFileSync(new URL(`../../patches/expo-notifications+${version}.patch`, import.meta.url), 'utf8');
  const { expo } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

  assert.match(patch, /^\+.*setCategory\(NotificationCompat\.CATEGORY_ALARM\)/m);
  // Sans quoi Gradle prend l'archive livrée par Expo, et ignore le patch.
  assert.deepEqual(expo.autolinking.android.buildFromSource, ['expo-notifications']);
});
