/**
 * Les minuteurs enregistrés sur le téléphone, sous la clé `timers.v1`.
 *
 * Ils survivent à l'application tuée : c'est ce qui permet de dire, à la
 * réouverture, qu'un minuteur a sonné pendant l'absence et à quelle heure.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseStoredTimers, type Timer } from './timerRules';

const KEY = 'timers.v1';

/**
 * Relit les minuteurs ; la validation est faite par `parseStoredTimers`.
 *
 * Une lecture qui échoue lève : rendre une liste vide ferait croire qu'il n'y a
 * aucun minuteur, et la prochaine écriture effacerait ceux qui sont enregistrés.
 */
export async function readTimers(): Promise<Timer[]> {
  return parseStoredTimers(await AsyncStorage.getItem(KEY));
}

export async function writeTimers(timers: Timer[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(timers));
}

/** Une seule modification à la fois : deux lectures-écritures croisées perdraient un minuteur. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Lit, transforme et réécrit la liste. Rien n'est écrit si la lecture échoue
 * ou si la transformation rend la liste inchangée.
 */
export function updateTimers(change: (timers: Timer[]) => Timer[]): Promise<Timer[]> {
  const run = queue.then(async () => {
    const current = await readTimers();
    const next = change(current);
    if (next !== current) await writeTimers(next);
    return next;
  });
  queue = run.catch(() => undefined);
  return run;
}
