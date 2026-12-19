/**
 * Le plan de travail.
 *
 * La fiche recette est faite pour décider : un badge, un résumé, deux boutons,
 * les ingrédients, les manquants, les adaptations — et la préparation en
 * sixième rubrique, à refaire défiler à chaque ouverture. En cuisine, on ne
 * décide plus : on exécute, téléphone posé à cinquante centimètres, mains
 * occupées, souvent sales.
 *
 * D'où un mode à part, qui ne garde que ce qui sert à ce moment-là :
 *
 * - **l'écran ne s'éteint pas** (`useKeepAwake`) — il se verrouillait au milieu
 *   de l'étape 4, et il fallait des mains propres pour le rallumer ;
 * - **les étapes passent de 15 à 21 px**, la taille d'un texte d'aide devenant
 *   celle d'une instruction ;
 * - **une étape se coche d'un appui** : après une interruption, on ne relit plus
 *   la séquence pour retrouver sa place ;
 * - **les ingrédients restent à un geste**, dans un panneau qui se pose
 *   par-dessus sans faire perdre la place ;
 * - **durées et températures sont composées dans la voix machine**, comme
 *   partout ailleurs dans l'application — ce sont elles qu'on cherche des yeux.
 */

import { useKeepAwake } from 'expo-keep-awake';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../components/ui';
import { toggleStep } from '../cooking/cookingProgress';
import { saveSession, type CookingSession } from '../cooking/cookingSessions';
import * as haptics from '../haptics';
import { colors, font, radius, spacing, text, thermal } from '../theme';
import { TimerTray } from '../timers/TimerTrayView';
import { useTimers } from '../timers/TimerProvider';
import { timerButtonFor } from '../timers/timerTray';
import { readSteps } from './recipeSteps';

/**
 * Ce qui se lit comme une durée ou une température dans une instruction.
 *
 * `10 min`, `180 °C`, `3 à 4 minutes` — la règle typographique de l'application
 * veut que tout ce qui est chiffré soit composé en machine. Ici elle a un usage
 * concret : ce sont exactement les fragments qu'on cherche des yeux en relevant
 * la tête d'une casserole.
 *
 * L'intervalle fait partie du motif. Sans lui, « pendant 3 à 4 minutes » ne
 * détachait que « 4 minutes » et donnait à lire une fourchette coupée en deux.
 *
 * Les poids et les longueurs restent en texte courant, volontairement : on les
 * a mesurés à la préparation, et détacher la moitié d'une phrase ne détache
 * plus rien.
 */
const MEASURE =
  /(\d+(?:[.,]\d+)?(?:\s?(?:à|-|–)\s?\d+(?:[.,]\d+)?)?\s?(?:°C|°|min(?:utes?)?|h(?:eures?)?|secondes?)\b)/gi;

function StepText({ value }: { value: string }) {
  const parts = useMemo(() => value.split(MEASURE), [value]);

  return (
    <Text style={styles.stepText}>
      {parts.map((part, index) =>
        // `split` avec un groupe capturant intercale les captures aux rangs
        // impairs : pas besoin de retester le motif.
        1 === index % 2 ? (
          <Text key={index} style={styles.measure}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/**
 * Le mode cuisine est une route (`/cooking/[sessionId]`), pas une fenêtre posée sur la
 * fiche : une notification de minuteur peut y ramener à froid, à la bonne étape, et
 * les étapes cochées vivent dans la session enregistrée, pas dans l'état d'un écran.
 *
 * `initialStep` (`?step=` d'une notification) fait défiler jusqu'à l'étape.
 */
/** L'adresse d'une session de cuisine : `/cooking/<identifiant>`, avec `?step=<n>` pour viser une étape. */
export type CookRoute = `/cooking/${string}`;

export function CookMode({ session: initial, initialStep }: { session: CookingSession; initialStep?: number }) {
  useKeepAwake();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { timers, start } = useTimers();

  const [session, setSession] = useState(initial);
  const [showIngredients, setShowIngredients] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const latest = useRef(initial);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const scroller = useRef<ScrollView>(null);
  const tops = useRef<Record<number, number>>({});
  const scrolledTo = useRef<number | null>(null);

  const recipe = session.recipe;
  const steps = useMemo(() => readSteps(recipe).steps, [recipe]);
  const total = steps.length;
  const completed = steps.filter((_, position) => session.stepsDone.includes(position)).length;

  const scrollToStep = (position: number) => {
    const top = tops.current[position];
    if (top === undefined || scrolledTo.current === position) return;
    scrolledTo.current = position;
    // Un défilement demandé avant que le contenu soit mesuré est ignoré : on laisse passer la mise en page.
    setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, top - spacing.sm), animated: false }), 100);
  };

  // Une notification touchée pendant que le mode cuisine est ouvert change `step` : on y va aussi.
  useEffect(() => {
    scrolledTo.current = null;
    if (initialStep !== undefined) scrollToStep(initialStep);
  }, [initialStep]);

  const toggle = (position: number) => {
    haptics.tap();
    const next = toggleStep(latest.current, position);
    latest.current = next;
    setSession(next);
    // Les enregistrements se suivent dans l'ordre des appuis : le dernier écrit est le dernier appui.
    saving.current = saving.current
      .then(() => saveSession(next))
      .then(() => setSaveError(false))
      .catch(() => setSaveError(true));
  };

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <View style={[styles.surface, { paddingTop: insets.top }]}>
      <View style={styles.head}>
        <Pressable
          onPress={close}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Quitter le mode cuisine"
          style={({ pressed }) => [styles.headButton, pressed && styles.headButtonPressed]}
        >
          <Icon name="close" size={22} color={colors.ink} />
        </Pressable>

        <View style={styles.headText}>
          <Text style={text.label}>Mode cuisine</Text>
          <Text style={[text.subheading, styles.headTitle]} numberOfLines={1}>
            {recipe.recipeName}
          </Text>
        </View>

        <Text style={styles.progress} accessibilityLabel={`${completed} étapes faites sur ${total}`}>
          {completed}/{total}
        </Text>
      </View>

      {/* Un segment par étape : la progression est un compte d'étapes réelles,
          pas un pourcentage lissé. */}
      <View style={styles.track} importantForAccessibility="no-hide-descendants">
        {steps.map((_, position) => (
          <View
            key={`track-${position}`}
            style={[styles.segment, session.stepsDone.includes(position) ? styles.segmentDone : null]}
          />
        ))}
      </View>

      {/* Tous les minuteurs en cours, en haut : le téléphone est posé, on les lit à bout de bras. */}
      <ScrollView style={styles.trayScroll} contentContainerStyle={styles.trayContent}>
        <TimerTray alwaysShowNotice />
      </ScrollView>

      {saveError ? (
        <Text style={styles.saveError}>Les étapes cochées n'ont pas pu être enregistrées sur le téléphone.</Text>
      ) : null}

      <ScrollView
        ref={scroller}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
        keyboardShouldPersistTaps="handled"
      >
        {steps.map((step, position) => {
          const checked = session.stepsDone.includes(position);
          const button = timerButtonFor(step);
          const running = timers.some(
            (timer) => timer.sessionId === session.id && timer.stepIndex === position && timer.state !== 'done',
          );

          return (
            <View
              key={`step-${position}`}
              style={styles.step}
              onLayout={(event) => {
                tops.current[position] = event.nativeEvent.layout.y;
                if (position === initialStep) scrollToStep(position);
              }}
            >
              <Pressable
                onPress={() => toggle(position)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                accessibilityLabel={`Étape ${position + 1}. ${step.text}`}
                accessibilityHint={checked ? 'Marquer comme à faire' : 'Marquer comme faite'}
                style={({ pressed }) => [styles.stepRow, checked && styles.stepDone, pressed && styles.stepPressed]}
              >
                <View style={[styles.marker, checked && styles.markerDone]}>
                  {checked ? (
                    <Icon name="check" size={16} color={colors.onInk} />
                  ) : (
                    <Text style={styles.markerNumber}>{position + 1}</Text>
                  )}
                </View>

                <View style={styles.stepBody}>
                  <StepText value={step.text} />
                </View>
              </Pressable>

              {button ? (
                <Pressable
                  onPress={() => {
                    haptics.tap();
                    void start({
                      sessionId: session.id,
                      stepIndex: position,
                      stepText: step.text,
                      recipeName: recipe.recipeName,
                      durationMs: button.durationMs,
                    });
                  }}
                  disabled={running}
                  accessibilityRole="button"
                  accessibilityLabel={
                    running
                      ? `Minuteur de l'étape ${position + 1} déjà lancé`
                      : `Lancer un minuteur de ${button.label} pour l'étape ${position + 1}`
                  }
                  accessibilityState={{ disabled: running }}
                  style={({ pressed }) => [
                    styles.timerButton,
                    running && styles.timerButtonRunning,
                    pressed && styles.stepPressed,
                  ]}
                >
                  <Icon name="timer-outline" size={22} color={colors.ink} />
                  <Text style={styles.timerButtonLabel}>{running ? 'Minuteur lancé' : button.label}</Text>
                  {button.rangeNote && !running ? <Text style={styles.timerButtonNote}>{button.rangeNote}</Text> : null}
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      {showIngredients ? (
        <View style={[styles.sheet, { bottom: insets.bottom + 76 }]}>
          <Text style={[text.label, styles.sheetTitle]}>Ingrédients · {recipe.servings} pers.</Text>
          <ScrollView style={styles.sheetList}>
            {recipe.ingredientsFromInventory.map((ingredient, position) => (
              <View key={`stock-${position}`} style={styles.ingredient}>
                <Text style={[text.body, styles.flex]}>{ingredient.label}</Text>
                <Text style={styles.ingredientAmount}>
                  {ingredient.quantity} {ingredient.unit}
                </Text>
              </View>
            ))}

            {/* Ce qui n'était pas au stock reste utile ici : on l'a acheté
                depuis, et il faut quand même savoir combien en mettre. */}
            {recipe.missingIngredients.map((ingredient, position) => (
              <View key={`missing-${position}`} style={styles.ingredient}>
                <Text style={[text.body, styles.flex]}>
                  {ingredient.label}
                  <Text style={styles.ingredientNote}>  à compléter</Text>
                </Text>
                <Text style={styles.ingredientAmount}>
                  {ingredient.quantity} {ingredient.unit}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={[styles.foot, { paddingBottom: insets.bottom + spacing.md }]}>
        <Pressable
          onPress={() => setShowIngredients((current) => !current)}
          accessibilityRole="button"
          accessibilityLabel={showIngredients ? 'Masquer les ingrédients' : 'Voir les ingrédients'}
          accessibilityState={{ expanded: showIngredients }}
          style={({ pressed }) => [styles.footButton, pressed && styles.footButtonPressed]}
        >
          <Icon name={showIngredients ? 'chevron-down' : 'format-list-bulleted'} size={20} color={colors.ink} />
          <Text style={[text.button, styles.footLabel]}>
            {showIngredients ? 'Masquer les ingrédients' : 'Ingrédients'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, backgroundColor: colors.ground },
  flex: { flex: 1 },

  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  headButton: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  headButtonPressed: { backgroundColor: colors.surfaceSunk },
  headText: { flex: 1 },
  headTitle: { marginTop: 2 },
  progress: { fontFamily: font.monoSemiBold, fontSize: 17, lineHeight: 22, color: colors.ink },

  track: { flexDirection: 'row', gap: 2, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  segment: { flex: 1, height: 3, borderRadius: 1, backgroundColor: colors.border },
  segmentDone: { backgroundColor: thermal.safe.line },

  list: { paddingHorizontal: spacing.lg },
  step: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  stepRow: { flexDirection: 'row', gap: spacing.md, padding: spacing.lg },
  trayScroll: { flexGrow: 0, maxHeight: '30%' },
  trayContent: { paddingHorizontal: spacing.lg },
  saveError: { ...text.small, color: thermal.critical.line, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  /** Un appui lance : la cible fait toute la largeur de la carte, pour des mains occupées. */
  timerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  timerButtonRunning: { backgroundColor: colors.surfaceSunk },
  timerButtonLabel: { fontFamily: font.monoSemiBold, fontSize: 18, lineHeight: 24, color: colors.ink },
  timerButtonNote: { fontFamily: font.mono, fontSize: 12, lineHeight: 17, color: colors.inkMuted },
  stepPressed: { backgroundColor: colors.surfaceSunk },
  /** Faite : elle reste lisible — on doit pouvoir revenir en arrière — mais recule. */
  stepDone: { opacity: 0.42, backgroundColor: colors.surfaceSunk },
  stepBody: { flex: 1, paddingTop: 3 },

  marker: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerDone: { backgroundColor: colors.ink, borderColor: colors.ink },
  markerNumber: { fontFamily: font.monoSemiBold, fontSize: 14, lineHeight: 18, color: colors.ink },

  /** 21 px : la taille d'une instruction lue debout, pas celle d'une notice. */
  stepText: { fontFamily: font.sans, fontSize: 21, lineHeight: 31, color: colors.ink },
  measure: { fontFamily: font.monoMedium, fontSize: 18, color: colors.ink },

  sheet: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    maxHeight: '52%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: spacing.lg,
  },
  sheetTitle: { marginBottom: spacing.md },
  sheetList: { flexGrow: 0 },
  ingredient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  ingredientAmount: { fontFamily: font.monoMedium, fontSize: 14, lineHeight: 19, color: colors.ink },
  ingredientNote: { ...text.small, color: thermal.soon.line },

  foot: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  footButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  footButtonPressed: { backgroundColor: colors.surfaceSunk },
  footLabel: { color: colors.ink },
});
