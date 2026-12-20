/**
 * La vue « Frise » du mode cuisine : au plus trois blocs, lus à 50 cm, mains occupées.
 *
 * Tout ce qui s'affiche vient de `timelineView` (pur, testé) ; ce composant ne fait que dessiner
 * et remonter deux gestes : « Commencer » une étape et la marquer « Fait ». Pendant un appui, le
 * parent gèle l'heure : le bloc « Maintenant » ne change pas sous le doigt.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../components/ui';
import { colors, font, radius, spacing, thermal } from '../theme';
import type { TimelineBlock, TimelineBlockLine, TimelineView } from './timelineView';

export function TimelineBoard({
  view,
  onStart,
  onDone,
  onPressingChange,
}: {
  view: TimelineView;
  onStart: (index: number) => void;
  onDone: (index: number) => void;
  /** Vrai du début à la fin d'un appui : la frise n'est pas recalculée pendant ce temps. */
  onPressingChange: (pressing: boolean) => void;
}) {
  const shown = new Set(view.blocks.flatMap((block) => block.lines.map((line) => line.index)));
  const alsoNow = view.parallel.filter((step) => !shown.has(step.index));

  const action = (label: string, onPress: () => void, accessibilityLabel: string, primary: boolean) => (
    <Pressable
      onPress={onPress}
      onPressIn={() => onPressingChange(true)}
      onPressOut={() => onPressingChange(false)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.action,
        primary ? styles.actionPrimary : null,
        pressed ? (primary ? styles.actionPrimaryPressed : styles.actionPressed) : null,
      ]}
    >
      <Icon name={primary ? 'play' : 'check'} size={22} color={primary ? colors.onInk : colors.ink} />
      <Text style={[styles.actionLabel, primary ? styles.actionLabelPrimary : null]}>{label}</Text>
    </Pressable>
  );

  const renderLine = (block: TimelineBlock, line: TimelineBlockLine) => {
    const doable = 'start' === block.kind || 'now' === block.kind;

    return (
      <View key={`line-${line.index}`} style={styles.line}>
        <Text style={'next' === block.kind ? styles.nextText : styles.stepText}>
          <Text style={styles.stepNumber}>{line.index + 1}. </Text>
          {line.text}
        </Text>
        {null !== line.remaining ? <Text style={styles.remaining}>{line.remaining}</Text> : null}

        {doable || 'background' === block.kind ? (
          <View style={styles.actions}>
            {doable && !line.started
              ? action('Commencer', () => onStart(line.index), `Commencer l'étape ${line.index + 1}`, true)
              : null}
            {action('Fait', () => onDone(line.index), `Marquer l'étape ${line.index + 1} comme faite`, false)}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.board}>
      {view.notice ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{view.notice}</Text>
        </View>
      ) : null}

      {view.blocks.length === 0 ? (
        <View style={styles.block}>
          <Text style={styles.stepText}>Toutes les étapes sont faites. Bon appétit !</Text>
        </View>
      ) : null}

      {view.blocks.map((block) => (
        <View
          key={block.kind}
          style={[styles.block, 'now' === block.kind || 'start' === block.kind ? styles.blockMain : null]}
        >
          <Text style={styles.title}>{block.title}</Text>
          {block.lines.map((line) => renderLine(block, line))}
          {'background' === block.kind && alsoNow.length > 0 ? (
            <Text style={styles.parallel}>
              Pendant ce temps, possible aussi : étape{alsoNow.length > 1 ? 's' : ''}{' '}
              {alsoNow.map((step) => step.index + 1).join(', ')}
            </Text>
          ) : null}
        </View>
      ))}

      {view.blocks.length > 0 ? (
        <Text style={styles.end} accessibilityLabel={view.endLabel}>
          {view.endLabel}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  board: { gap: spacing.md },
  notice: {
    borderWidth: 1,
    borderColor: thermal.soon.line,
    backgroundColor: thermal.soon.wash,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  noticeText: { fontFamily: font.sans, fontSize: 22, lineHeight: 30, color: colors.ink },
  block: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  blockMain: { borderColor: colors.ink },
  title: { fontFamily: font.sansSemiBold, fontSize: 22, lineHeight: 28, color: colors.inkMuted },
  line: { gap: spacing.sm },
  stepNumber: { fontFamily: font.monoSemiBold, fontSize: 22, color: colors.inkMuted },
  stepText: { fontFamily: font.sansMedium, fontSize: 24, lineHeight: 33, color: colors.ink },
  nextText: { fontFamily: font.sans, fontSize: 22, lineHeight: 30, color: colors.ink },
  remaining: { fontFamily: font.monoSemiBold, fontSize: 24, lineHeight: 32, color: thermal.safe.line },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: 60,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  actionPressed: { backgroundColor: colors.surfaceSunk },
  actionPrimary: { backgroundColor: colors.ink, borderColor: colors.ink },
  actionPrimaryPressed: { backgroundColor: colors.inkPressed },
  actionLabel: { fontFamily: font.sansSemiBold, fontSize: 22, lineHeight: 28, color: colors.ink },
  actionLabelPrimary: { color: colors.onInk },
  parallel: { fontFamily: font.sans, fontSize: 22, lineHeight: 30, color: colors.inkMuted },
  end: { fontFamily: font.monoSemiBold, fontSize: 24, lineHeight: 32, color: colors.ink, textAlign: 'center' },
});
