import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { dishArt, foodArt, type DishArt, type FoodArt } from './art';
import { grounds, palette, type Ground } from './tokens';

/** The two cracks of a broken plate, drawn in the color of the ground: one sees through them. */
const CRACKS = [
  { d: 'M150 40l52 120-34 62 66 78-20 74 56 122', width: 20 },
  { d: 'M234 300l98-26 64 54 104-22', width: 16 },
];

/** Where the edge of the screen or of the card cuts the plate: its food moves to what is left of it. */
export type PlateView = 'whole' | 'left' | 'corner';

const FOOD_PLACE: Record<PlateView, readonly [x: number, y: number, scale: number]> = {
  whole: [130, 130, 5],
  left: [84, 168, 4.7],
  corner: [128, 222, 3.9],
};

function plateMarkup(ground: Ground, dish: DishArt, food: FoodArt | undefined, broken: boolean, view: PlateView): string {
  const { base, shade } = grounds[ground];
  const [x, y, scale] = FOOD_PLACE[view];
  const content = undefined === food ? dishArt[dish] : `<g transform="translate(${x} ${y}) scale(${scale})">${foodArt[food]}</g>`;
  const cracks = broken
    ? CRACKS.map(
        ({ d, width }) =>
          `<path d="${d}" fill="none" stroke="${base}" stroke-width="${width}" stroke-linejoin="bevel"/>`,
      ).join('')
    : '';

  return (
    '<svg viewBox="0 0 520 520">' +
    `<circle cx="260" cy="272" r="236" fill="${shade}"/>` +
    `<circle cx="260" cy="260" r="236" fill="${palette.white}"/>` +
    `<circle cx="260" cy="260" r="174" fill="${palette.mist}"/>` +
    '<circle cx="260" cy="260" r="164" fill="#F7FAF8"/>' +
    `${content}${cracks}</svg>`
  );
}

/**
 * The plate: the one picture every screen is built around. It holds the dish of
 * the evening, a food, the cutlery of a quiet night; empty, it waits; broken, it
 * says something failed. Always decorative: the title next to it says the same.
 */
export const Plate = React.memo(function Plate({
  ground,
  size,
  dish = 'empty',
  food,
  broken = false,
  view = 'whole',
  style,
}: {
  ground: Ground;
  size: number;
  dish?: DishArt;
  food?: FoodArt;
  broken?: boolean;
  view?: PlateView;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[{ width: size, height: size }, style]}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <SvgXml xml={plateMarkup(ground, dish, food, broken, view)} width={size} height={size} />
    </View>
  );
});

/** The big plate at the top of a screen, cut by the right edge. */
export function HeroPlate(props: Omit<React.ComponentProps<typeof Plate>, 'size' | 'view' | 'style'>) {
  return <Plate {...props} size={500} view="left" style={styles.hero} />;
}

/** A food alone, on a round well: the start of every row. */
export const FoodDot = React.memo(function FoodDot({
  food,
  size = 52,
  fill = palette.mist,
}: {
  food: FoodArt;
  size?: number;
  fill?: string;
}) {
  return (
    <View
      style={{ width: size, height: size }}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <SvgXml
        xml={`<svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="26" fill="${fill}"/>${foodArt[food]}</svg>`}
        width={size}
        height={size}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  hero: { position: 'absolute', left: 74, top: -150 },
});
