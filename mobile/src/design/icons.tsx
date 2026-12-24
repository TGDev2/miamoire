import React from 'react';
import { SvgXml } from 'react-native-svg';

import { palette } from './tokens';

/** Drawn in 24 x 24, round ends, one stroke: the hand of the logo. */
const shapes = {
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  search: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4 4"/>',
  play: '<path d="M8 5.500l11 6.500-11 6.500z" fill="currentColor"/>',
  pause: '<path d="M8.500 6v12M15.500 6v12"/>',
  pencil: '<path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-3.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 3.5L20 15M20 20v-5h-5"/>',
  sliders: '<path d="M5 7h7M18 7h1M5 17h1M12 17h7"/><circle cx="15" cy="7" r="2.6"/><circle cx="9" cy="17" r="2.6"/>',
  heart: '<path d="M12 20S4 14.5 4 9a4.2 4.2 0 0 1 8-2 4.2 4.2 0 0 1 8 2c0 5.5-8 11-8 11z"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/>',
  undo: '<path d="M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3"/>',
  torch: '<path d="M8 4h8v3l-2 4v9h-4v-9L8 7zM12 13v1"/>',
  camera: '<path d="M4 8.500h4L9.500 6h5L16 8.500h4V19H4z"/><circle cx="12" cy="13.500" r="3"/>',
  home: '<path d="M4 11l8-7 8 7v9H4zM10 20v-5h4v5"/>',
} as const;

export type Picto = keyof typeof shapes;

export function Pictogram({
  name,
  size = 26,
  color = palette.ink,
  weight = 2.6,
}: {
  name: Picto;
  size?: number;
  color?: string;
  weight?: number;
}) {
  return (
    <SvgXml
      xml={`<svg viewBox="0 0 24 24" fill="none" color="${color}" stroke="${color}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`}
      width={size}
      height={size}
    />
  );
}
