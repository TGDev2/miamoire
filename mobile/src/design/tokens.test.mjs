import assert from 'node:assert/strict';
import { test } from 'node:test';

import { grounds, palette, textOn } from './tokens.ts';

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test('the text of a screen reads on every ground', () => {
  for (const [name, { base }] of Object.entries(grounds)) {
    const ratio = contrast(textOn(name), base);
    assert.ok(ratio >= 4.5, `${name}: ${ratio.toFixed(2)}`);
  }
});

test('every other text and fill pair reads', () => {
  const pairs = [
    ['white', 'ink'],
    ['white', 'inkPressed'],
    ['ink', 'mist'],
    ['ink', 'mistPressed'],
    ['muted', 'white'],
    ['muted', 'mist'],
    ['soon', 'white'],
    ['alert', 'alertWash'],
    ['alertPressed', 'alertWash'],
    ['white', 'alert'],
    ['goodText', 'goodWash'],
  ];

  for (const [text, fill] of pairs) {
    const ratio = contrast(palette[text], palette[fill]);
    assert.ok(ratio >= 4.5, `${text} on ${fill}: ${ratio.toFixed(2)}`);
  }
});
