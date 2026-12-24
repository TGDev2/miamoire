import type { ConsumptionLine, Unit } from '../api/types.ts';
import { frenchNumber } from './quantity.ts';

/** The amounts as the recipe gives them, ready to be corrected. */
export function amountsOf(proposal: readonly ConsumptionLine[]): Record<string, string> {
  return Object.fromEntries(proposal.map(({ key, quantity }) => [key, frenchNumber(quantity)]));
}

/** « 1,5 » as « 1.5 ». Empty is zero; unreadable is `null`, and has to be said. */
export function parseQuantity(raw: string | undefined): number | null {
  const text = (raw ?? '').trim();
  if ('' === text) return 0;

  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : null;
}

/** What leaves the cupboards: at zero, a line is no longer one. */
export function usedLines(proposal: readonly ConsumptionLine[], amounts: Record<string, string>): ConsumptionLine[] {
  return proposal.flatMap((line) => {
    const quantity = parseQuantity(amounts[line.key]);
    return null !== quantity && quantity > 0 ? [{ ...line, quantity }] : [];
  });
}

export interface Shortage {
  label: string;
  available: number;
  unit: Unit;
}

/** What is left of the foods that ran short, from the body of the refusal. */
export function shortagesIn(details: Record<string, unknown> | null): Shortage[] {
  const lines = details?.proposal;
  if (!Array.isArray(lines)) return [];

  return lines.filter(
    (line): line is Shortage =>
      null !== line && 'object' === typeof line && 'string' === typeof line.label && 'number' === typeof line.available && 'string' === typeof line.unit,
  );
}
