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

export function titleFor(
  item: Pick<StockItem, 'effectiveUseByBasis'> & { variant: Pick<StockItem['variant'], 'name'> },
): string {
  switch (item.effectiveUseByBasis) {
    // A quality limit, not an expiry: no "périme" for frozen food.
    case 'frozen':
      return `${item.variant.name} attend au congélateur depuis longtemps`;
    case 'thawed':
      return `${item.variant.name}, décongelé, est à consommer`;
    case 'estimated':
      return `${item.variant.name} est à vérifier`;
    case 'after_opening':
      return `${item.variant.name}, entamé, périme bientôt`;
    default:
      return `${item.variant.name} périme bientôt`;
  }
}

/**
 * Une date déduite d'une durée de conservation ne s'annonce pas comme une date
 * lue sur un emballage : « avant le 2 août » ferait jeter une salade encore bonne.
 * Une date issue de la durée après ouverture le dit tout autant : ce n'est pas
 * ce qui est imprimé sur l'emballage, mais ce que l'ouverture a changé.
 */
export function bodyFor(
  item: Pick<StockItem, 'displayQuantity' | 'displayUnit' | 'effectiveUseBy' | 'effectiveUseByBasis'>,
): string {
  const quantity = `${item.displayQuantity} ${item.displayUnit}`;
  const date = item.effectiveUseBy
    ? new Date(item.effectiveUseBy).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
    : '';

  switch (item.effectiveUseByBasis) {
    case 'frozen':
      return `Il reste ${quantity}. Qualité optimale jusqu'au ${date} : encore sain, à cuisiner sans tarder.`;
    case 'thawed':
      return `Il reste ${quantity}, décongelé : à consommer avant le ${date}.`;
    case 'after_opening':
      return `Il reste ${quantity}, entamé : à utiliser avant le ${date}.`;
    case 'estimated':
      return `Il reste ${quantity}. Fraîcheur estimée jusqu'au ${date} : vérifiez avant de consommer.`;
    default:
      return `Il reste ${quantity} à consommer avant le ${date}.`;
  }
}
