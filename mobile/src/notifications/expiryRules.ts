import type { StockItem } from '../api/types';

/** Trois jours : de quoi cuisiner le produit avant qu'il ne soit perdu. */
export const ALERT_DAYS_BEFORE = 3;

/** Heure de l'alerte : le matin, quand on décide encore des repas de la journée. */
export const ALERT_HOUR = 9;

/**
 * `null` quand le lot n'a pas d'échéance effective ou qu'il est déjà épuisé.
 *
 * Fondée sur `effectiveUseBy` — la plus proche de la date imprimée/estimée et
 * de la durée de conservation après ouverture — et non sur la seule
 * `expirationDate` : un lot entamé peut se dégrader plus vite que sa date
 * imprimée ne le dit, et l'alerte doit alors arriver plus tôt, pas plus tard.
 */
export function alertDateFor(item: Pick<StockItem, 'effectiveUseBy' | 'remainingQuantity'>): Date | null {
  if (item.effectiveUseBy === null || item.remainingQuantity <= 0) return null;

  // « 2026-07-29 » interprété localement : `new Date('2026-07-29')` serait en UTC
  // et décalerait l'alerte d'un jour selon le fuseau.
  const [year, month, day] = item.effectiveUseBy.split('-').map(Number);
  if (!year || !month || !day) return null;

  return new Date(year, month - 1, day - ALERT_DAYS_BEFORE, ALERT_HOUR, 0, 0, 0);
}

/** Une alerte dont l'instant est passé ne se programme plus. */
export function isAlertPending(alertDate: Date | null, now: number): boolean {
  return alertDate !== null && alertDate.getTime() > now;
}

/** « 2026-07-29 » read locally, as in `alertDateFor`. */
function dayOf(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

type AlertItem = Pick<StockItem, 'effectiveUseByBasis' | 'effectiveUseBy' | 'displayQuantity' | 'displayUnit'> & {
  variant: Pick<StockItem['variant'], 'name'>;
};

/**
 * The name comes first and stands alone: it is what the household typed, often
 * plural, and no article or agreement can be guessed from it.
 *
 * The alert rings three days ahead, so the weekday names one day only, and
 * « d'ici vendredi » includes Friday.
 */
export function titleFor(item: Pick<AlertItem, 'effectiveUseByBasis' | 'effectiveUseBy' | 'variant'>): string {
  const { name } = item.variant;
  const weekday = item.effectiveUseBy
    ? dayOf(item.effectiveUseBy).toLocaleDateString('fr-FR', { weekday: 'long' })
    : null;
  const until = null === weekday ? 'bientôt' : `d'ici ${weekday}`;

  switch (item.effectiveUseByBasis) {
    // A quality limit, not an expiry: frozen food is never announced as lost.
    case 'frozen':
      return `${name} : toujours au congélateur`;
    case 'thawed':
      return `${name}, décongelé : à manger ${until}`;
    case 'estimated':
      return `${name} : un coup d'œil ?`;
    case 'after_opening':
      return `${name}, entamé : à finir ${until}`;
    default:
      return `${name} : à manger ${until}`;
  }
}

/**
 * Une date déduite d'une durée de conservation ne s'annonce pas comme une date
 * lue sur un emballage : « avant le 2 août » ferait jeter une salade encore bonne.
 */
export function bodyFor(item: Omit<AlertItem, 'variant'>): string {
  const left = `Il en reste ${item.displayQuantity} ${item.displayUnit}.`;
  const date = item.effectiveUseBy
    ? dayOf(item.effectiveUseBy).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
    : null;

  if (null === date) return left;

  switch (item.effectiveUseByBasis) {
    case 'frozen':
      return `${left} Meilleur avant le ${date}, toujours sain après.`;
    case 'estimated':
      return `${left} Tient sans doute jusqu'au ${date} : vérifiez avant de cuisiner.`;
    // Read days later, the weekday of the title no longer says which one: the date does.
    default:
      return `${left} À manger jusqu'au ${date}.`;
  }
}
