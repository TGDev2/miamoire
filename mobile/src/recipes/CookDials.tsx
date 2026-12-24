import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Dial } from '../design/Dial';
import { Pictogram, type Picto } from '../design/icons';
import { palette, space, touch, type, type Ground } from '../design/tokens';
import * as haptics from '../haptics';
import { useTimers } from '../timers/TimerProvider';
import { displayedRemainingMs, type Timer } from '../timers/timerRules';
import { itemSpeech, trayItems, type TrayItem } from '../timers/timerTray';
import { useNow } from '../timers/useNow';

const CAPTIONS = { running: undefined, paused: 'en pause', done: "c'est cuit" } as const;

/**
 * The timers of the dish: one fills the plate, several share the table and the
 * gestures go to the one that was touched, at first the next to ring.
 */
export function CookDials({ timers, ground, size, rung }: { timers: readonly Timer[]; ground: Ground; size: number; rung?: Timer }) {
  const { pause, resume, extend, stop } = useTimers();
  const [picked, setPicked] = useState<string | null>(null);
  const now = useNow(timers.some(({ state }) => 'running' === state));

  const items = trayItems([...timers], now);
  const held = items.find(({ id }) => id === (rung?.id ?? picked)) ?? items[0];
  const leftOf = (item: TrayItem) => {
    const timer = timers.find(({ id }) => id === item.id);
    return undefined === timer || timer.durationMs <= 0 ? 0 : displayedRemainingMs(timer, now) / timer.durationMs;
  };

  const act = (gesture: (id: string) => Promise<void>) => () => {
    haptics.tap();
    void gesture(held.id);
  };

  const small = Math.min(150, size * 0.62);
  /** Beside a small plate, over the edge of a big one. */
  const aside = size < 220 ? -space.xxl - space.lg : -space.xl;
  const pills = undefined === rung && (items.length > 1 || 'paused' === held.state);

  return (
    <View style={styles.dials}>
      {1 === items.length ? (
        <View>
          <View accessible accessibilityRole="timer" accessibilityLabel={itemSpeech(held)}>
            <Dial
              ground={ground}
              size={size}
              left={leftOf(held)}
              time={held.remaining}
              caption={CAPTIONS[held.state] ?? held.label}
              state={held.state}
            />
          </View>
          {'running' === held.state ? (
            <>
              <Corner label={`Mettre en pause : ${held.label}`} onPress={act(pause)} style={{ left: aside }}>
                <Pictogram name="pause" size={28} color={palette.white} weight={3} />
              </Corner>
              <Corner label={`Ajouter une minute : ${held.label}`} onPress={act(extend)} style={{ right: aside }}>
                <Text style={[type.button, styles.onInk]}>+1</Text>
              </Corner>
            </>
          ) : null}
        </View>
      ) : (
        <View style={styles.row}>
          {items.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => {
                haptics.select();
                setPicked(item.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={itemSpeech(item)}
              accessibilityState={{ selected: item.id === held.id }}
              style={[styles.small, { width: small }]}
            >
              <Dial ground={ground} size={small} left={leftOf(item)} time={item.remaining} state={item.state} />
              <Text numberOfLines={2} style={[type.small, styles.name, item.id === held.id && styles.nameHeld]}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {pills ? (
        <View style={styles.row}>
          {'paused' === held.state ? (
            <Pill label="Reprendre" picto="play" onPress={act(resume)} main />
          ) : 'running' === held.state ? (
            <Pill label="Pause" onPress={act(pause)} />
          ) : null}
          {'paused' === held.state ? null : <Pill label="+ 1 min" onPress={act(extend)} />}
          <Pill label="Arrêter" onPress={act(stop)} />
        </View>
      ) : null}
    </View>
  );
}

function Corner({ label, onPress, style, children }: { label: string; onPress: () => void; style: object; children: React.ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.corner, style, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

function Pill({ label, picto, onPress, main = false }: { label: string; picto?: Picto; onPress: () => void; main?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.pill, main && styles.pillMain, pressed && styles.pressed]}
    >
      {picto ? <Pictogram name={picto} size={20} color={main ? palette.white : palette.ink} /> : null}
      <Text style={[type.button, { color: main ? palette.white : palette.ink }]}>{label}</Text>
    </Pressable>
  );
}

const CORNER = 60;

const styles = StyleSheet.create({
  dials: { alignItems: 'center', gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.md },
  small: { alignItems: 'center', gap: space.xs },
  name: { color: palette.ink, textAlign: 'center' },
  nameHeld: { textDecorationLine: 'underline' },
  corner: {
    position: 'absolute',
    bottom: -space.sm,
    width: CORNER,
    height: CORNER,
    borderRadius: CORNER / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.ink,
  },
  onInk: { color: palette.white },
  pill: {
    minHeight: touch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: 18,
    borderRadius: touch / 2,
    backgroundColor: palette.white,
  },
  pillMain: { backgroundColor: palette.ink },
  pressed: { opacity: 0.6 },
});
