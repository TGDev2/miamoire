import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { Pictogram, type Picto } from './icons';
import { corner, face, grounds, palette, space, touch, type } from './tokens';

export type ButtonKind = 'main' | 'quiet' | 'white' | 'go' | 'loss' | 'final';

/**
 * `main` is the answer to the title, once per screen. `quiet` is on the sheet,
 * `white` on a ground, `go` ends a gesture that repeats. `loss` opens a question about something that goes away;
 * `final` is the answer to that question, in the dialog only.
 */
const buttons: Record<ButtonKind, { fill: string; pressed: string; text: string }> = {
  main: { fill: palette.ink, pressed: palette.inkPressed, text: palette.white },
  quiet: { fill: palette.mist, pressed: palette.mistPressed, text: palette.ink },
  white: { fill: palette.white, pressed: palette.mist, text: palette.ink },
  go: { fill: grounds.coral.base, pressed: grounds.coral.shade, text: palette.ink },
  loss: { fill: palette.alertWash, pressed: palette.alertWashPressed, text: palette.alert },
  final: { fill: palette.alert, pressed: palette.alertPressed, text: palette.white },
};

export function Button({
  label,
  onPress,
  kind = 'main',
  picto,
  disabled = false,
  loading = false,
  hint,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  picto?: Picto;
  disabled?: boolean;
  /** The label stays: a button at work keeps saying what it does. */
  loading?: boolean;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const skin = buttons[kind];
  const inactive = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? skin.pressed : skin.fill },
        inactive && styles.inactive,
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={skin.text} size="small" /> : null}
      {!loading && picto ? <Pictogram name={picto} size={22} color={skin.text} /> : null}
      <Text style={[type.button, styles.buttonText, { color: skin.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Two buttons of equal weight, side by side. */
export function Pair({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.pair}>
      {React.Children.toArray(children).map((child, position) => (
        <View key={position} style={styles.half}>{child}</View>
      ))}
    </View>
  );
}

export function RoundButton({
  picto,
  label,
  onPress,
  fill = palette.white,
  color = palette.ink,
  /** The height of a `Button`: they stand side by side. */
  size = 60,
  disabled = false,
  style,
}: {
  picto: Picto;
  /** Said by the screen reader: the drawing alone names nothing. */
  label: string;
  onPress: () => void;
  fill?: string;
  color?: string;
  size?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.round,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: fill },
        pressed && styles.pressed,
        disabled && styles.inactive,
        style,
      ]}
    >
      <Pictogram name={picto} size={Math.round(size / 2) - 3} color={color} />
    </Pressable>
  );
}

export function TextLink({
  label,
  onPress,
  color = palette.ink,
  style,
}: {
  label: string;
  onPress: () => void;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.link, pressed && styles.pressed, style]}
    >
      <Text style={[type.label, styles.linkText, { color }]}>{label}</Text>
    </Pressable>
  );
}

export interface Choice<Value extends string> {
  value: Value;
  label: string;
}

/** A set of answers to pick from, all in view. One or several: the caller decides. */
export function Choices<Value extends string>({
  options,
  selected,
  onPress,
  onGround = false,
}: {
  options: ReadonlyArray<Choice<Value>>;
  selected: readonly Value[];
  onPress: (value: Value) => void;
  /** White instead of mist, when the set sits on a colored ground. */
  onGround?: boolean;
}) {
  return (
    <View style={styles.choices}>
      {options.map(({ value, label }) => {
        const active = selected.includes(value);

        return (
          <Pressable
            key={value}
            onPress={() => onPress(value)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.choice,
              { backgroundColor: active ? palette.ink : onGround ? palette.white : palette.mist },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[type.label, { color: active ? palette.white : palette.ink }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({
  label,
  hint,
  onGround = false,
  style,
  ...input
}: TextInputProps & { label: string; hint?: string; onGround?: boolean; ref?: React.Ref<TextInput> }) {
  return (
    <View style={styles.field}>
      <Text style={[type.label, styles.ink]}>{label}</Text>
      <TextInput
        placeholderTextColor={palette.muted}
        accessibilityLabel={label}
        accessibilityHint={hint}
        style={[styles.input, { backgroundColor: onGround ? palette.white : palette.mist }, style]}
        {...input}
      />
      {hint ? <Text style={[type.small, styles.muted]}>{hint}</Text> : null}
    </View>
  );
}

/** A yes or no that applies at once. The whole row is the target. */
export function Toggle({
  label,
  detail,
  value,
  onChange,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={detail}
      accessibilityState={{ checked: value }}
      style={styles.toggle}
    >
      <View style={styles.toggleText}>
        <Text style={[type.button, styles.ink]}>{label}</Text>
        {detail ? <Text style={[type.small, styles.muted]}>{detail}</Text> : null}
      </View>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Switch value={value} trackColor={{ true: palette.ink, false: '#C3D2CB' }} thumbColor={palette.white} />
      </View>
    </Pressable>
  );
}

/** « Combien ? » for things one counts. */
export function Counter({
  value,
  unit,
  onChange,
  min = 1,
  max = 999,
  onGround = false,
}: {
  value: number;
  unit: string;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  onGround?: boolean;
}) {
  const fill = onGround ? palette.white : palette.mist;

  return (
    <View style={styles.counter}>
      <RoundButton
        picto="minus"
        label={`Un de moins, ${value} ${unit}`}
        fill={fill}
        disabled={value <= min}
        onPress={() => onChange(Math.max(min, value - 1))}
      />
      <Text style={styles.count} accessibilityLiveRegion="polite">
        {value}
      </Text>
      <RoundButton
        picto="plus"
        label={`Un de plus, ${value} ${unit}`}
        fill={fill}
        disabled={value >= max}
        onPress={() => onChange(Math.min(max, value + 1))}
      />
      <Text style={[type.button, styles.ink, styles.shrink]}>{unit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.7 },
  inactive: { opacity: 0.4 },

  button: {
    minHeight: 60,
    paddingHorizontal: 18,
    paddingVertical: space.sm,
    borderRadius: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  /** Long labels wrap: a truncated action is a guess. */
  buttonText: { flexShrink: 1, textAlign: 'center' },

  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },

  round: { alignItems: 'center', justifyContent: 'center' },

  link: { minHeight: touch, justifyContent: 'center', alignItems: 'center' },
  linkText: { textDecorationLine: 'underline', textAlign: 'center' },

  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    minHeight: touch,
    paddingHorizontal: 18,
    paddingVertical: space.sm,
    borderRadius: touch / 2,
    justifyContent: 'center',
  },

  field: { gap: space.sm },
  input: {
    minHeight: 58,
    paddingHorizontal: 18,
    paddingVertical: space.md,
    borderRadius: corner.field,
    color: palette.ink,
    fontFamily: face.semiBold,
    fontSize: 20,
  },

  toggle: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: space.lg },
  toggleText: { flex: 1 },

  counter: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  count: {
    minWidth: 44,
    textAlign: 'center',
    fontFamily: face.extraBold,
    fontSize: 40,
    lineHeight: 46,
    color: palette.ink,
  },
});
