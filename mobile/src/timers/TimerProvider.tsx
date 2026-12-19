/**
 * Les minuteurs, partagés par tous les écrans.
 *
 * Un minuteur est un fait enregistré (`timers.v1`) : ce contexte le charge,
 * le fait évoluer (lancer, pause, reprise, +1 min, arrêt) et dit quand il a
 * sonné application ouverte. Quitter le mode cuisine, ouvrir une autre fiche
 * ou une autre application ne le touche pas : seul un geste sur le bandeau le fait.
 *
 * Chaque changement passe par `updateTimers` (une file, lecture puis écriture) et
 * rend la liste enregistrée : l'écran n'affiche jamais autre chose que ce qui est écrit.
 */

import { useRouter } from 'expo-router';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as haptics from '../haptics';
import { colors, font, radius, spacing, text, thermal } from '../theme';
import {
  cancelTimerNotification,
  readTimerAlertStatus,
  rescheduleTimerNotifications,
  syncTimerNotification,
} from './timerNotifications';
import {
  extendTimer,
  pauseTimer,
  resumeTimer,
  settleTimers,
  startTimer,
  stopTimer,
  upsertTimer,
  type Timer,
  type TimerStart,
} from './timerRules';
import { readTimers, updateTimers } from './timerStore';
import { permissionNotice } from './timerTray';

/** Un minuteur qui vient de sonner, application ouverte. */
interface FiredAlert {
  timerId: string;
  sessionId: string;
  stepIndex: number;
  label: string;
  recipeName: string;
}

interface TimersContextValue {
  timers: Timer[];
  /** Le message sur les autorisations, `null` quand tout va bien. */
  notice: string | null;
  /** Une erreur de stockage : le geste n'a pas été enregistré. */
  problem: string | null;
  start: (input: TimerStart) => Promise<void>;
  pause: (id: string) => Promise<void>;
  resume: (id: string) => Promise<void>;
  extend: (id: string) => Promise<void>;
  stop: (id: string) => Promise<void>;
}

const TimersContext = createContext<TimersContextValue | null>(null);

export function useTimers(): TimersContextValue {
  const value = useContext(TimersContext);
  if (value === null) throw new Error('useTimers doit être appelé sous TimerProvider.');
  return value;
}

const ONE_MINUTE = 60_000;

/** Un setTimeout ne tient pas au-delà de 2^31 ms ; on se réveille au moins toutes les minutes. */
const MAX_WAIT = ONE_MINUTE;

export function TimerProvider({ children }: { children: React.ReactNode }) {
  const [timers, setTimers] = useState<Timer[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fired, setFired] = useState<FiredAlert | null>(null);
  const known = useRef<Map<string, Timer['state']>>(new Map());

  const refreshNotice = useCallback(async () => {
    try {
      const status = await readTimerAlertStatus();
      setNotice(
        permissionNotice({
          notifications: status.notificationsGranted ? 'granted' : status.canAskAgain ? 'undetermined' : 'denied',
          exactAlarm: status.exactAlarms === 'exact',
        }),
      );
    } catch {
      setNotice(null);
    }
  }, []);

  /** Montre la liste enregistrée ; le minuteur qui vient de passer à « terminé » ouvert à l'écran déclenche le signal. */
  const show = useCallback((next: Timer[], signal: boolean) => {
    if (signal) {
      const justDone = next.find((timer) => timer.state === 'done' && known.current.get(timer.id) === 'running');
      if (justDone) {
        setFired({
          timerId: justDone.id,
          sessionId: justDone.sessionId,
          stepIndex: justDone.stepIndex,
          label: justDone.label,
          recipeName: justDone.recipeName,
        });
        haptics.success();
      }
    }
    known.current = new Map(next.map((timer) => [timer.id, timer.state]));
    setTimers(next);
  }, []);

  /** Lit, passe à « terminé » ce dont l'échéance est passée, et reprogramme les alarmes (un arrêt forcé les efface). */
  const settle = useCallback(
    async (signal: boolean) => {
      try {
        const next = await updateTimers((current) => {
          const settled = settleTimers(current, Date.now());
          return settled.some((timer, index) => timer.state !== current[index].state) ? settled : current;
        });
        show(next, signal);
        await rescheduleTimerNotifications(next);
        setProblem(null);
      } catch {
        // Un stockage illisible ne doit pas empêcher d'utiliser l'application ; rien n'est écrit.
        setProblem('Les minuteurs enregistrés sur le téléphone sont illisibles.');
      }
    },
    [show],
  );

  useEffect(() => {
    void settle(false);
    void refreshNotice();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void settle(false);
        void refreshNotice();
      }
    });

    return () => subscription.remove();
  }, [settle, refreshNotice]);

  // Application ouverte, le minuteur qui arrive à son échéance sonne ici aussi : bandeau et vibration.
  const nextEnd = useMemo(
    () => timers.filter((timer) => timer.state === 'running').reduce((min, timer) => Math.min(min, timer.endsAt), Infinity),
    [timers],
  );
  // L'attente est plafonnée à une minute : chaque réveil réarme la suivante. Sans cela, un réveil
  // arrivé avant l'échéance ne changeait rien, `nextEnd` restait le même, et un minuteur de plus
  // d'une minute ne passait jamais à « terminé » tant que l'écran restait ouvert.
  const [wake, setWake] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return undefined;

    const handle = setTimeout(
      () => {
        void settle(true);
        setWake((count) => count + 1);
      },
      Math.min(Math.max(nextEnd - Date.now(), 0) + 50, MAX_WAIT),
    );
    return () => clearTimeout(handle);
  }, [nextEnd, settle, wake]);

  /** Applique un changement à la liste enregistrée, puis met la notification d'accord. */
  const change = useCallback(
    async (id: string, apply: (timer: Timer, now: number) => Timer | null) => {
      const now = Date.now();
      try {
        const next = await updateTimers((current) => {
          const settled = settleTimers(current, now);
          const timer = settled.find((entry) => entry.id === id);
          if (!timer) return current;
          const changed = apply(timer, now);
          return changed === null ? stopTimer(settled, id) : upsertTimer(settled, changed);
        });
        show(next, false);
        setProblem(null);

        const updated = next.find((entry) => entry.id === id);
        if (updated) await syncTimerNotification(updated, now);
        else await cancelTimerNotification(id);
      } catch {
        setProblem("Le minuteur n'a pas pu être modifié.");
      }
      await refreshNotice();
    },
    [show, refreshNotice],
  );

  const start = useCallback(
    async (input: TimerStart) => {
      const now = Date.now();
      const timer = startTimer(input, now);
      try {
        show(await updateTimers((current) => upsertTimer(current, timer)), false);
        setProblem(null);
        await syncTimerNotification(timer, now);
      } catch {
        setProblem("Le minuteur n'a pas pu être enregistré.");
      }
      await refreshNotice();
    },
    [show, refreshNotice],
  );

  const value = useMemo<TimersContextValue>(
    () => ({
      timers,
      notice,
      problem,
      start,
      pause: (id) => change(id, (timer, now) => pauseTimer(timer, now)),
      resume: (id) => change(id, (timer, now) => resumeTimer(timer, now)),
      extend: (id) => change(id, (timer, now) => extendTimer(timer, ONE_MINUTE, now)),
      stop: (id) => change(id, () => null),
    }),
    [timers, notice, problem, start, change],
  );

  return (
    <TimersContext.Provider value={value}>
      {children}
      <FiredBanner alert={fired} onClose={() => setFired(null)} />
    </TimersContext.Provider>
  );
}

/**
 * Le signal dans l'application : un bandeau au-dessus de tout, qui reste jusqu'à
 * ce qu'on le ferme. Un appui mène à l'étape.
 */
function FiredBanner({ alert, onClose }: { alert: FiredAlert | null; onClose: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  if (alert === null) return null;

  return (
    <View
      style={[styles.banner, { top: insets.top + spacing.sm }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <Pressable
        style={styles.bannerBody}
        accessibilityRole="button"
        accessibilityLabel={`Minuteur terminé : ${alert.label}, ${alert.recipeName}. Voir l'étape.`}
        onPress={() => {
          onClose();
          router.push(`/cooking/${encodeURIComponent(alert.sessionId)}?step=${alert.stepIndex}`);
        }}
      >
        <Text style={styles.bannerTitle}>Minuteur terminé</Text>
        <Text style={styles.bannerLabel} numberOfLines={2}>
          {alert.label}
        </Text>
        <Text style={styles.bannerRecipe} numberOfLines={1}>
          {alert.recipeName}
        </Text>
      </Pressable>
      <Pressable style={styles.bannerClose} accessibilityRole="button" accessibilityLabel="Fermer" onPress={onClose}>
        <Text style={[text.button, styles.bannerCloseText]}>Fermer</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: thermal.critical.line,
    borderRadius: radius.lg,
    zIndex: 1000,
  },
  bannerBody: { flex: 1, padding: spacing.lg, gap: 2 },
  bannerTitle: { fontFamily: font.monoMedium, fontSize: 12, lineHeight: 16, color: thermal.critical.line },
  bannerLabel: { fontFamily: font.sansSemiBold, fontSize: 19, lineHeight: 25, color: colors.ink },
  bannerRecipe: { ...text.small },
  bannerClose: { minHeight: 48, minWidth: 72, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  bannerCloseText: { color: colors.ink },
});
