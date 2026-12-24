/**
 * Les notifications des minuteurs : programmées sur le téléphone, à l'échéance.
 *
 * Elles ont leur canal (`kitchen-timer`), leur préfixe d'identifiant (`timer:`) et ne
 * touchent jamais aux notifications d'une autre partie de l'application :
 * chaque annulation vise un identifiant qui commence par `timer:`.
 *
 * L'échéance est tenue par Android (AlarmManager), pas par l'application : la
 * notification arrive application tuée et téléphone en veille. Elle n'arrive à
 * l'heure exacte que si Android autorise les alarmes exactes : c'est le rôle de
 * la permission `USE_EXACT_ALARM` déclarée dans `app.json`.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { timersToReschedule, type Timer } from './timerRules';

export const TIMER_CHANNEL_ID = 'kitchen-timer';

/** Le canal d'avant : il suivait la sonnerie du téléphone, donc ne sonnait pas en mode vibreur. */
const FORMER_CHANNEL_ID = 'timer';

export const TIMER_PREFIX = 'timer:';

/** Le motif de vibration : deux longues impulsions, reconnaissables dans une cuisine bruyante. */
const VIBRATION_PATTERN = [0, 700, 300, 700, 300, 700];

/**
 * Ce que le téléphone permet aux minuteurs.
 *
 * `exactAlarms` :
 * - `exact` : Android déclenche l'alarme à l'heure (permission accordée à l'installation, ou inutile) ;
 * - `unverified` : Android 12 accorde la permission à l'installation mais la laisse retirer dans les
 *   réglages, et rien ne permet de le vérifier depuis l'application ; la notification peut alors être retardée.
 */
export interface TimerAlertStatus {
  notificationsGranted: boolean;
  /** Faux quand la personne a refusé pour de bon : seule la page des réglages peut alors l'accorder. */
  canAskAgain: boolean;
  exactAlarms: 'exact' | 'unverified';
}

/**
 * `USE_EXACT_ALARM` est accordée à l'installation et ne se retire pas à partir
 * d'Android 13 (API 33) ; avant Android 12 (API 31), aucune permission n'est
 * nécessaire. Seul Android 12 et 12L (API 31 et 32) laissent un doute.
 */
export function exactAlarmsFor(os: string, apiLevel: number): TimerAlertStatus['exactAlarms'] {
  if (os !== 'android') return 'exact';
  return apiLevel === 31 || apiLevel === 32 ? 'unverified' : 'exact';
}

export function timerNotificationRequest(timer: Timer): Notifications.NotificationRequestInput {
  return {
    identifier: `${TIMER_PREFIX}${timer.id}`,
    content: {
      title: timer.label,
      body: `${timer.recipeName} : le minuteur est terminé.`,
      sound: true,
      vibrate: VIBRATION_PATTERN,
      priority: Notifications.AndroidNotificationPriority.MAX,
      data: { kind: 'timer', timerId: timer.id, sessionId: timer.sessionId, step: timer.stepIndex },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: timer.endsAt,
      channelId: TIMER_CHANNEL_ID,
    },
  };
}

/**
 * Le canal se crée une fois ; Android ignore ensuite tout changement de son ou de vibration.
 *
 * Pas de clé `sound` : expo-notifications prend sa valeur pour un nom de fichier
 * (« default » n'en est pas un) ; absente, le canal reçoit le son de notification
 * par défaut du téléphone.
 *
 * L'usage est celui d'une alarme, comme le minuteur de l'horloge : un téléphone
 * laissé en vibreur sur le plan de travail sonne quand même.
 *
 * Depuis Android 16, le canal ne suffit pas : la notification doit elle aussi se dire
 * alarme, ce qu'ajoute `patches/expo-notifications+*.patch`.
 */
export async function ensureTimerChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Notifications.setNotificationChannelAsync(TIMER_CHANNEL_ID, {
    name: 'Minuteurs',
    description: 'Sonne quand un minuteur de cuisine est terminé.',
    importance: Notifications.AndroidImportance.MAX,
    enableVibrate: true,
    vibrationPattern: VIBRATION_PATTERN,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    audioAttributes: {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
    },
  });
  await Notifications.deleteNotificationChannelAsync(FORMER_CHANNEL_ID);
}

export async function readTimerAlertStatus(): Promise<TimerAlertStatus> {
  const permissions = await Notifications.getPermissionsAsync();

  return {
    notificationsGranted: permissions.granted,
    canAskAgain: permissions.canAskAgain,
    exactAlarms: exactAlarmsFor(Platform.OS, Number(Platform.Version)),
  };
}

/** Crée le canal et demande l'autorisation des notifications si elle peut encore l'être. */
export async function requestTimerAlerts(): Promise<TimerAlertStatus> {
  await ensureTimerChannel();

  const current = await readTimerAlertStatus();
  if (current.notificationsGranted || !current.canAskAgain) return current;

  await Notifications.requestPermissionsAsync();

  return readTimerAlertStatus();
}

function identifierOf(target: Timer | string): string | null {
  const id = typeof target === 'string' ? target : target?.id;
  return typeof id === 'string' && id !== '' ? `${TIMER_PREFIX}${id}` : null;
}

/** Annule la notification d'un minuteur (arrêt, pause). */
export async function cancelTimerNotification(target: Timer | string): Promise<void> {
  const identifier = identifierOf(target);
  if (identifier === null) return;

  await Notifications.cancelScheduledNotificationAsync(identifier);
}

/**
 * Met la notification d'accord avec le minuteur : programmée à son échéance
 * s'il est en cours, annulée s'il est en pause ou terminé. Sert au départ, à la
 * pause, à la reprise et à l'allongement ; l'arrêt passe par `cancelTimerNotification`.
 *
 * Rend `false` quand la notification n'a pas pu être programmée (autorisation
 * refusée) : le minuteur reste utilisable à l'écran.
 */
export async function syncTimerNotification(timer: Timer, now: number = Date.now()): Promise<boolean> {
  await cancelTimerNotification(timer);

  if (timer.state !== 'running' || timer.endsAt <= now) return true;

  const status = await requestTimerAlerts();
  if (!status.notificationsGranted) return false;

  await Notifications.scheduleNotificationAsync(timerNotificationRequest(timer));
  return true;
}

/**
 * Reprogramme la notification de chaque minuteur en cours, à l'ouverture et au
 * retour au premier plan : un arrêt forcé efface les alarmes, pas les minuteurs
 * enregistrés. Ne demande aucune autorisation : sans elle, rien n'est programmé.
 */
export async function rescheduleTimerNotifications(timers: Timer[], now: number = Date.now()): Promise<void> {
  const pending = timersToReschedule(timers, now);
  if (pending.length === 0) return;

  const status = await readTimerAlertStatus();
  if (!status.notificationsGranted) return;

  await ensureTimerChannel();
  for (const timer of pending) {
    await cancelTimerNotification(timer);
    await Notifications.scheduleNotificationAsync(timerNotificationRequest(timer));
  }
}

/** Retire toutes les notifications de minuteur programmées, et elles seules. */
export async function cancelAllTimerNotifications(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();

  await Promise.all(
    scheduled
      .filter((entry) => entry.identifier.startsWith(TIMER_PREFIX))
      .map((entry) => Notifications.cancelScheduledNotificationAsync(entry.identifier)),
  );
}
