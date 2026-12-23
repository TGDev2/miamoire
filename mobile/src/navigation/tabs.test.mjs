import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { TABS, litTab } from './tabs.ts';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('each tab lights itself, and a screen without a tab lights the one it comes from', () => {
  for (const { route } of TABS) assert.equal(litTab(route), route);
  assert.equal(litTab('profile'), 'index');
  assert.equal(litTab('scan'), null);
});

test('no screen of the tab group is left without a way in', () => {
  const routes = readdirSync(new URL('../../app/(tabs)', import.meta.url))
    .map((file) => file.replace('.tsx', ''))
    .filter((route) => '_layout' !== route);

  for (const route of routes) {
    assert.ok(litTab(route) !== null || 'scan' === route, `${route} has no parent tab`);
  }

  assert.ok(source('./TabBar.tsx').includes("navigate('scan')"), 'the round button opens the scanner');
  assert.ok(source('../../app/(tabs)/today.tsx').includes("push('/cook')"), 'À table leads to the wishes');
  for (const door of ['/quick-consume', '/saved', '/meal-plan', '/review', '/cuts', '/shopping-review']) {
    assert.ok(source('../../app/(tabs)/today.tsx').includes(`go('${door}')`), `À table leads to ${door}`);
  }
  assert.ok(source('../../app/(tabs)/index.tsx').includes("push('/profile')"), 'Placards leads to the household');
});

test('the application opens on the dinner table, not on the stock', () => {
  assert.ok(source('../../app/index.tsx').includes("'/today'"));
  assert.ok(source('../../app/setup.tsx').includes("replace('/today')"));
});
