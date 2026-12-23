import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createToasts, NOTICE_MS, OFFER_MS, UNDO_MS } from './toasts.ts';

function setUp(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen = { toast: null };
  const toasts = createToasts((toast) => {
    seen.toast = toast;
  });
  const sent = [];
  const gesture = (message, commit = async () => undefined, extra = {}) => ({
    message,
    commit: () => {
      sent.push(message);
      return commit();
    },
    ...extra,
  });

  return { toasts, seen, sent, gesture, tick: (ms) => t.mock.timers.tick(ms) };
}

/** Lets the rejected requests reach their `catch`. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

const refuse = async () => {
  throw new Error('Réseau coupé');
};
const news = { message: 'Vos trois plats sont prêts', label: 'Voir', onPress: () => undefined };

test('a gesture leaves only once the time to undo is over', (t) => {
  const { toasts, seen, sent, gesture, tick } = setUp(t);

  toasts.commitWithUndo(gesture('Lait'));
  tick(UNDO_MS - 1);
  assert.deepEqual(sent, []);
  tick(1);
  assert.deepEqual(sent, ['Lait']);
  assert.equal(seen.toast, null);
});

test('an undone gesture never leaves', (t) => {
  const { toasts, sent, gesture, tick } = setUp(t);
  let restored = 0;

  toasts.commitWithUndo(gesture('Lait', undefined, { onUndo: () => restored++ }));
  toasts.undo();
  tick(UNDO_MS * 2);

  assert.deepEqual(sent, []);
  assert.equal(restored, 1);
});

test('the failure of a first gesture does not lose the second one', async (t) => {
  const { toasts, seen, sent, gesture, tick } = setUp(t);

  toasts.commitWithUndo(gesture('Lait', refuse));
  toasts.commitWithUndo(gesture('Pain'));
  await settle();

  // « Annuler » is still there for the bread.
  assert.equal(seen.toast.kind, 'undo');
  assert.equal(seen.toast.message, 'Pain');

  tick(UNDO_MS);
  assert.deepEqual(sent, ['Lait', 'Pain']);
  assert.equal(seen.toast.kind, 'failure');
  assert.equal(seen.toast.message, 'Réseau coupé');

  tick(OFFER_MS);
  assert.equal(seen.toast, null);
});

test('news waits for the end of an undo instead of sending the gesture', (t) => {
  const { toasts, seen, sent, gesture, tick } = setUp(t);

  toasts.commitWithUndo(gesture('Lait'));
  toasts.announce(news);
  assert.equal(seen.toast.kind, 'undo');
  assert.deepEqual(sent, []);

  tick(UNDO_MS);
  assert.equal(seen.toast.kind, 'offer');
});

test('news shows right after an undo is used', (t) => {
  const { toasts, seen, gesture } = setUp(t);

  toasts.commitWithUndo(gesture('Lait'));
  toasts.announce(news);
  toasts.undo();

  assert.equal(seen.toast.message, news.message);
});

test('a notice releases the gesture it replaces', (t) => {
  const { toasts, seen, sent, gesture, tick } = setUp(t);

  toasts.commitWithUndo(gesture('Lait'));
  toasts.notify('Recette enregistrée');

  assert.deepEqual(sent, ['Lait']);
  tick(NOTICE_MS);
  assert.equal(seen.toast, null);
});

test('leaving the application sends the gesture and removes « Annuler »', (t) => {
  const { toasts, seen, sent, gesture } = setUp(t);

  toasts.commitWithUndo(gesture('Lait'));
  toasts.announce(news);
  toasts.leave();
  assert.deepEqual(sent, ['Lait']);
  assert.equal(seen.toast, null);

  toasts.resume();
  assert.equal(seen.toast.message, news.message);
});
