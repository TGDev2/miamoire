/**
 * Le canal de succès — celui qui manquait.
 *
 * L'interface partagée savait dire deux choses : « ça a échoué » (`ErrorBanner`)
 * et « ça charge » (`Loader`). Rien ne disait « c'est fait ». Un lot ajouté, un
 * yaourt consommé, un code-barres lu ne produisaient aucun accusé de réception :
 * l'écran changeait, et il fallait le croire.
 *
 * ## Pourquoi l'action part APRÈS la pastille, et non avant
 *
 * « Jeter » et « Tout consommer » sont irréversibles, et l'API n'a pas d'inverse
 * à leur opposer : on ne « dé-jette » pas un lot. Deux réponses classiques, et
 * pourquoi aucune ne convient — une confirmation avant chaque geste alourdit
 * précisément le parcours le plus fréquent de l'application ; une compensation
 * après coup demanderait au serveur un chemin qui n'existe pas.
 *
 * D'où le choix retenu : **la requête est retenue cinq secondes**. L'écran se met
 * à jour tout de suite, la barre du bas se vide à vue, et « Annuler » n'annule
 * pas une écriture — il l'empêche. Zéro tap ajouté, aucune invention côté
 * serveur, et un geste réellement réversible.
 *
 * Le seul mode de panne est de perdre l'action (application tuée pendant les cinq
 * secondes), jamais de la jouer deux fois : au pire l'aliment reste en stock.
 * C'est le bon sens de l'échec pour un inventaire. Le passage en arrière-plan
 * envoie d'ailleurs immédiatement ce qui est en attente.
 *
 * L'ordre de ces gestes est dans `toasts.ts`, testé sans React ; ici, le dessin.
 */

import { useSegments } from 'expo-router';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as haptics from '../haptics';
import { useReducedMotion } from '../motion';
import { TAB_BAR_HEIGHT } from '../navigation/TabBar';
import { corner, face, palette, space, touch, type } from '../design/tokens';
import { createToasts, DURATIONS, type Announcement, type Toast, type UndoableAction } from './toasts';

interface FeedbackApi {
  /** Une pastille qui informe et disparaît. */
  notify: (message: string) => void;
  /** The same, for a gesture that did not go through. */
  notifyFailure: (message: string) => void;
  /**
   * News nobody asked for at this instant. It waits for the end of a pending
   * undo: `notify` would send the held request at once, and take « Annuler »
   * away from someone about to press it.
   */
  announce: (announcement: Announcement) => void;
  /** Une pastille qui retient l'action le temps de se raviser. */
  commitWithUndo: (action: UndoableAction) => void;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

export function useFeedback(): FeedbackApi {
  const api = useContext(FeedbackContext);

  if (null === api) {
    throw new Error('useFeedback demande un FeedbackProvider au-dessus de lui.');
  }

  return api;
}

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [toasts] = useState(() => createToasts(setToast, haptics.failure));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if ('active' === state) toasts.resume();
      else toasts.leave();
    });

    return () => {
      subscription.remove();
      toasts.dispose();
    };
  }, [toasts]);

  return (
    <FeedbackContext.Provider value={toasts}>
      <View style={styles.host}>
        {children}
        {null === toast ? null : (
          <ToastView
            key={toast.id}
            toast={toast}
            onUndo={() => {
              haptics.tap();
              toasts.undo();
            }}
            onFollow={(announcement) => {
              haptics.tap();
              toasts.follow(announcement);
            }}
          />
        )}
      </View>
    </FeedbackContext.Provider>
  );
}

function ToastView({
  toast,
  onUndo,
  onFollow,
}: {
  toast: Toast;
  onUndo: () => void;
  onFollow: (announcement: Announcement) => void;
}) {
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const reducedMotion = useReducedMotion();

  const entrance = useRef(new Animated.Value(0)).current;
  const drain = useRef(new Animated.Value(1)).current;

  // Les cinq onglets portent une barre en bas ; les écrans de pile, non. La
  // pastille ne doit couvrir la navigation dans aucun des deux cas.
  const overTabBar = segments.some((segment) => '(tabs)' === segment);

  useEffect(() => {
    entrance.setValue(reducedMotion ? 1 : 0);

    const animation = Animated.parallel([
      Animated.timing(entrance, { toValue: 1, duration: 180, useNativeDriver: true }),
      // Le compte à rebours est une information, pas un ornement : il se joue
      // même quand le système demande de réduire les animations.
      Animated.timing(drain, {
        toValue: 0,
        duration: DURATIONS[toast.kind],
        useNativeDriver: true,
      }),
    ]);

    animation.start();

    return () => animation.stop();
  }, [drain, entrance, reducedMotion, toast.id, toast.kind]);

  const { announcement } = toast;
  const offer = announcement
    ? { label: announcement.label, hint: undefined, onPress: () => onFollow(announcement) }
    : 'undo' === toast.kind
      ? { label: 'Annuler', hint: "Empêche l'action de partir", onPress: onUndo }
      : null;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.dock,
        { bottom: insets.bottom + (overTabBar ? TAB_BAR_HEIGHT : 0) + space.md },
        {
          opacity: entrance,
          transform: [
            { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          ],
        },
      ]}
    >
      <View
        style={[styles.toast, 'failure' === toast.kind && styles.failure]}
        accessibilityLiveRegion={'failure' === toast.kind ? 'assertive' : 'polite'}
      >
        <Text style={[type.label, styles.message]} numberOfLines={3}>
          {toast.message}
        </Text>

        {null !== offer ? (
          <Pressable
            onPress={offer.onPress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={offer.label}
            accessibilityHint={offer.hint}
            style={({ pressed }) => [styles.offer, pressed && styles.offerPressed]}
          >
            <Text style={[type.label, styles.offerLabel]}>{offer.label}</Text>
          </Pressable>
        ) : null}

        {/* Le temps qui reste pour se raviser, dessiné : la barre se vide d'un
            bord à l'autre. `scaleX` part sur le fil de rendu — elle ne saccade
            donc pas pendant que la requête libérée traverse le réseau. */}
        {'undo' === toast.kind ? (
          <Animated.View
            style={[styles.countdown, { transform: [{ scaleX: drain }] }]}
            importantForAccessibility="no-hide-descendants"
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },

  dock: { position: 'absolute', left: space.lg, right: space.lg },

  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    paddingLeft: 22,
    paddingRight: space.sm,
    paddingVertical: space.sm,
    borderRadius: 32,
    backgroundColor: palette.ink,
    overflow: 'hidden',
  },
  failure: { backgroundColor: palette.alert },
  message: { flex: 1, color: palette.white },

  offer: {
    minHeight: touch,
    paddingHorizontal: 20,
    borderRadius: corner.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.white,
  },
  offerPressed: { backgroundColor: palette.mistPressed },
  offerLabel: { fontFamily: face.extraBold, color: palette.ink },

  countdown: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: palette.white,
    opacity: 0.45,
    transformOrigin: 'left',
  },
});
