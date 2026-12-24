import type { InventoryIngredient, ShoppingAdvisorCandidate, ShoppingListItem } from '../api/types.ts';
import type { Ground } from '../design/tokens.ts';
import { daysUntil, inSentence, whenText } from '../dinner/tonight.ts';
import { foodName } from '../recipes/foodName.ts';
import { amountText, ofFood } from '../stock/stockText.ts';

/** « 1 kg », « 2 », nothing when nobody said how much. */
export function itemAmount({ quantity, unitLabel }: Pick<ShoppingListItem, 'quantity' | 'unitLabel'>): string {
  return null === quantity ? '' : amountText({ displayQuantity: quantity, displayUnit: unitLabel, quantityIsEstimated: false });
}

/**
 * What is left to take, then what is in the bag. Applied when the list is read,
 * never when a line is ticked: in a shop, a list that moves under the finger ticks
 * the wrong line.
 */
export function inOrder(items: readonly ShoppingListItem[]): ShoppingListItem[] {
  return [...items.filter(({ checked }) => !checked), ...items.filter(({ checked }) => checked)];
}

type Stock = Pick<InventoryIngredient, 'variantId' | 'quantity' | 'unitLabel' | 'quantityIsEstimated' | 'earliestExpiration'>;

/** The food an advice is about. */
export const adviceName = ({ variant }: ShoppingAdvisorCandidate) => foodName(variant.culinaryLabel);

export const isLow = ({ kind }: ShoppingAdvisorCandidate) => 'running_out' === kind;

/** « il en reste 500 g », as the stock counts it. */
export function leftText(stock: Stock | undefined): string {
  if (undefined === stock) return '';
  return `il en reste ${amountText({ displayQuantity: stock.quantity, displayUnit: stock.unitLabel, quantityIsEstimated: stock.quantityIsEstimated })}`;
}

export function adviceTitle(candidate: ShoppingAdvisorCandidate): string {
  const food = ofFood(inSentence(adviceName(candidate)));

  switch (candidate.kind) {
    case 'use_soon_dont_add':
      return `Pas ${food}`;
    case 'running_out':
      return `Bientôt plus ${food}`;
    default:
      return `Assez ${food}`;
  }
}

/** Why, from what the cupboards hold. Without them, the reason of the server. */
export function adviceReason(candidate: ShoppingAdvisorCandidate, stock: Stock | undefined, now: Date): string {
  if (undefined === stock) return candidate.reasoning;

  const left = leftText(stock);
  const start = left.charAt(0).toUpperCase() + left.slice(1);

  switch (candidate.kind) {
    case 'use_soon_dont_add':
      if (null === stock.earliestExpiration) return `${start}, à manger bientôt.`;
      if (daysUntil(stock.earliestExpiration, now) < 0) return `${start}, mais la date est passée.`;
      return `${start}, à manger ${byWhen(stock.earliestExpiration, now)}.`;
    case 'sufficient_for_planned_meals':
      return `${start} : assez pour les repas prévus.`;
    case 'running_out':
      return `${start}, de quoi tenir quelques jours à votre rythme.`;
    default:
      return `${start} : de quoi voir venir.`;
  }
}

/** « demain », « avant lundi »: a day alone needs « avant ». */
export function byWhen(iso: string, now: Date): string {
  const days = daysUntil(iso, now);
  const when = whenText(days, iso);

  return days <= 1 ? when : `avant ${days > 6 ? 'le ' : ''}${when}`;
}

const SURE = {
  certaine: "J'en suis sûr.",
  elevee: "J'en suis presque sûr.",
  moyenne: "C'est probable, sans plus.",
} as const;

export const adviceTrust = ({ confidence }: ShoppingAdvisorCandidate) => SURE[confidence];

export function adviceGround({ kind }: ShoppingAdvisorCandidate): Ground {
  if ('running_out' === kind) return 'coral';
  return 'use_soon_dont_add' === kind ? 'green' : 'yellow';
}

/** What the list contradicts comes first: it is what one is about to buy for nothing. */
export function notWorthBuying(candidates: readonly ShoppingAdvisorCandidate[]): ShoppingAdvisorCandidate[] {
  const kept = candidates.filter((candidate) => !isLow(candidate));

  return [
    ...kept.filter(({ existingShoppingListItemId }) => null !== existingShoppingListItemId),
    ...kept.filter(({ existingShoppingListItemId }) => null === existingShoppingListItemId),
  ];
}
