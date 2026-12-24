import type { BottomTabBarProps } from 'expo-router/js-tabs';
import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RoundButton } from '../design/controls';
import { face, grounds, palette, space, touch, type } from '../design/tokens';
import { TABS, litTab } from './tabs';

/** What the bar takes above the gesture area. A toast docks right above it. */
export const TAB_BAR_HEIGHT = 76;

/** The bar would ride on top of the keyboard and hide the field being typed in. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const ios = 'ios' === Platform.OS;
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setOpen(true));
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setOpen(false));

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return open;
}

/** Three words and one round button: the places, and the gesture that fills them. */
export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const current = state.routes[state.index];
  const lit = litTab(current.name);

  // The scanner takes the whole phone, and has its own way out.
  if (keyboardOpen || 'scan' === current.name) return null;

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + space.sm }]} accessibilityRole="tablist">
      {TABS.map(({ route, label }) => {
        const active = route === lit;
        const target = state.routes.find((entry) => entry.name === route);

        return (
          <Pressable
            key={route}
            onPress={() => {
              if (!target) return;
              const event = navigation.emit({ type: 'tabPress', target: target.key, canPreventDefault: true });
              if (current.name !== route && !event.defaultPrevented) navigation.navigate(route);
            }}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              style={[type.label, active ? styles.active : styles.idle]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}

      <RoundButton
        picto="plus"
        label="Ajouter des courses"
        size={60}
        fill={grounds.coral.base}
        onPress={() => navigation.navigate('scan')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space.sm,
    paddingHorizontal: space.lg,
    backgroundColor: palette.white,
    borderTopWidth: 1,
    borderTopColor: grounds.white.shade,
  },
  tab: { minWidth: 72, minHeight: touch, paddingHorizontal: space.xs, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  active: { fontFamily: face.extraBold, color: palette.ink },
  idle: { color: palette.muted },
});
