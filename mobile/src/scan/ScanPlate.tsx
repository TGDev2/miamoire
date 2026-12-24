import React from 'react';
import { StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { foodArt, type FoodArt } from '../design/art';
import { grounds, palette } from '../design/tokens';

/**
 * The plate one shows the products to: the camera is its well. The rim is drawn
 * over the image rather than clipping it — Android paints a camera on a surface
 * of its own, which ignores round corners.
 */
export function ScanPlate({ size, food, children }: { size: number; food?: FoodArt; children?: React.ReactNode }) {
  const inset = size * (72 / 520);

  return (
    <View style={{ width: size, height: size }}>
      <View style={[StyleSheet.absoluteFill, { margin: inset, backgroundColor: palette.mistPressed }]}>{children}</View>
      <View
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <SvgXml
          xml={
            '<svg viewBox="0 0 520 520">' +
            `<path fill-rule="evenodd" d="M0 0h520v520H0zM260 16a244 244 0 1 0 0 488a244 244 0 1 0 0-488z" fill="${grounds.night.base}"/>` +
            `<circle cx="260" cy="260" r="215" fill="none" stroke="${palette.white}" stroke-width="66"/>` +
            (undefined === food
              ? ''
              : `<circle cx="260" cy="260" r="184" fill="${palette.mistPressed}"/><g transform="translate(91 91) scale(6.5)">${foodArt[food]}</g>`) +
            `<path d="M66 260h388" stroke="${grounds.coral.base}" stroke-width="9" stroke-linecap="round"/>` +
            '</svg>'
          }
          width={size}
          height={size}
        />
      </View>
    </View>
  );
}
