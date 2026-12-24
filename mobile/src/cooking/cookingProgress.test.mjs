import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isPast } from './cookingProgress.ts';

const HOUR = 3_600_000;

test('the same dish another day starts again from the beginning', () => {
  assert.equal(isPast({ createdAt: 0 }, 5 * HOUR), false);
  assert.equal(isPast({ createdAt: 0 }, 24 * HOUR), true);
});
