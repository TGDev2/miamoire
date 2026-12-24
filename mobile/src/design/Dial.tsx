import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { face, grounds, palette, type, type Ground } from './tokens';

/** What is cooking: warm, on every ground. */
const HOT = '#FFE7AE';
const RADIUS = 121;
const AROUND = 2 * Math.PI * RADIUS;

/** A timer is a plate too: its rim empties as the time runs out. */
export function Dial({
  ground,
  size,
  left,
  time,
  caption,
  state = 'running',
}: {
  ground: Ground;
  size: number;
  /** What is left of the time, from 1 to 0. */
  left: number;
  time: string;
  /** Under the time, when the plate is big enough to hold it. */
  caption?: string;
  state?: 'running' | 'paused' | 'done';
}) {
  const share = 'done' === state ? 1 : Math.min(1, Math.max(0, left));
  const rim = 'done' === state ? palette.soon : 'paused' === state ? palette.rest : palette.ink;
  // « 1:02:05 » is longer than « 6:40 »: it keeps inside the plate.
  const digits = (size * (time.length > 5 ? 0.17 : 0.26)) | 0;

  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 274 274">
        <Circle cx={137} cy={141} r={133} fill={grounds[ground].shade} />
        <Circle cx={137} cy={134} r={133} fill={palette.white} />
        <Circle cx={137} cy={134} r={RADIUS} fill="none" stroke={palette.mistPressed} strokeWidth={15} />
        <Circle
          cx={137}
          cy={134}
          r={RADIUS}
          fill="none"
          stroke={rim}
          strokeWidth={15}
          strokeLinecap={share < 1 && share > 0 ? 'round' : 'butt'}
          strokeDasharray={`${AROUND * share} ${AROUND}`}
          transform="rotate(-90 137 134)"
        />
        <Circle cx={137} cy={134} r={104} fill={HOT} />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.middle, { paddingHorizontal: size * 0.17 }]}>
        <Text maxFontSizeMultiplier={1.1} style={[styles.time, { fontSize: digits, lineHeight: digits * 1.08 }]}>
          {time}
        </Text>
        {undefined !== caption ? (
          <Text numberOfLines={2} maxFontSizeMultiplier={1.1} style={[type.small, styles.caption]}>
            {caption}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { alignItems: 'center', justifyContent: 'center' },
  time: { fontFamily: face.extraBold, color: palette.ink, letterSpacing: -1.5, fontVariant: ['tabular-nums'] },
  caption: { color: palette.ink, fontFamily: face.semiBold, textAlign: 'center' },
});
