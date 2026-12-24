/**
 * The tokens of the « Assiette » interface.
 *
 * One rule: **the plate is white, the ground carries the color**. Each screen
 * picks one ground, puts its plate and its title on it, and its actions on a
 * white sheet. Text is always `ink`, on every ground: `tokens.test.mjs` checks
 * each pair at 4.5:1.
 *
 * `../theme.ts` still serves the screens that have not been redrawn yet. A
 * redrawn screen imports from here only, never from both.
 */

export const palette = {
  ink: '#123B35',
  inkPressed: '#1F5048',
  /** Secondary text, on white and mist only. */
  muted: '#4C635B',
  white: '#FFFFFF',
  /** Quiet fills: secondary buttons, fields, the well of a plate. */
  mist: '#EAF1EE',
  mistPressed: '#DCE7E2',
  /** On hold: a timer that waits, a step still far. */
  rest: '#8FA59B',
  /** A button over the camera, on the only dark ground. */
  nightFill: '#335953',
  /** What calls for attention: a loss, a refusal, a question left open. */
  alert: '#A32F18',
  alertPressed: '#8A2814',
  alertWash: '#FFE3DB',
  alertWashPressed: '#FFD2C5',
  /** A date that is close, as text on white. */
  soon: '#B93A20',
  goodWash: '#DDF1E0',
  goodText: '#15492F',
} as const;

/** The grounds, each with the shade its plate casts. */
export const grounds = {
  coral: { base: '#FF7659', shade: '#E45A3E' },
  yellow: { base: '#FFC53D', shade: '#E5A51C' },
  green: { base: '#9ED9A6', shade: '#79BE86' },
  blue: { base: '#A9D8EE', shade: '#7FBAD6' },
  lilac: { base: '#CDBDF5', shade: '#A995DD' },
  ice: { base: '#C9E7F2', shade: '#9CC9DA' },
  /** The camera screens: the only ground that carries white text. */
  night: { base: '#123B35', shade: '#0B2A26' },
  white: { base: '#FFFFFF', shade: '#DCE7E2' },
} as const;

export type Ground = keyof typeof grounds;

export function textOn(ground: Ground): string {
  return 'night' === ground ? palette.white : palette.ink;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Side margin of every screen. */
export const gutter = space.xl;

export const corner = { field: 18, card: 26, sheet: 28, pill: 999 } as const;

/** No target is smaller than this, whatever it looks like. */
export const touch = 48;

/** Weights go through `fontFamily`: Android ignores `fontWeight` on a loaded font. */
export const face = {
  medium: 'Gabarito_500Medium',
  semiBold: 'Gabarito_600SemiBold',
  extraBold: 'Gabarito_800ExtraBold',
} as const;

export const type = {
  hero: { fontFamily: face.extraBold, fontSize: 50, lineHeight: 50, letterSpacing: -1.4 },
  title: { fontFamily: face.extraBold, fontSize: 42, lineHeight: 43, letterSpacing: -1.1 },
  step: { fontFamily: face.extraBold, fontSize: 34, lineHeight: 38, letterSpacing: -0.7 },
  dialog: { fontFamily: face.extraBold, fontSize: 27, lineHeight: 32, letterSpacing: -0.4 },
  section: { fontFamily: face.extraBold, fontSize: 22, lineHeight: 27, letterSpacing: -0.3 },
  row: { fontFamily: face.semiBold, fontSize: 20, lineHeight: 25 },
  button: { fontFamily: face.semiBold, fontSize: 19, lineHeight: 23 },
  body: { fontFamily: face.medium, fontSize: 19, lineHeight: 25 },
  label: { fontFamily: face.semiBold, fontSize: 18, lineHeight: 23 },
  small: { fontFamily: face.medium, fontSize: 16, lineHeight: 21 },
} as const;
