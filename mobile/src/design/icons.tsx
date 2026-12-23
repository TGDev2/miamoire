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
  pencil: '<path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3"/>',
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
      xml={`<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`}
      width={size}
      height={size}
    />
  );
}
