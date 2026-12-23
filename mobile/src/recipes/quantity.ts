import type { Unit } from '../api/types.ts';

/** A number as one types it in French: « 0,6 ». */
export const frenchNumber = (value: number) => number(value, 3);

const number = (value: number, digits: number) =>
  String(Math.round(value * 10 ** digits) / 10 ** digits).replace('.', ',');

/**
 * A quantity as one says it in a kitchen: « 1,2 kg », « 20 cl », « 4 ». A piece
 * has no unit to print: « 4 unité » says less than « 4 ». Nobody weighs 0,6 kg.
 */
export function quantityText(quantity: number, unit: Unit): string {
  switch (unit) {
    case 'g':
      return quantity >= 1000 ? `${number(quantity / 1000, 2)} kg` : `${number(quantity, quantity < 10 ? 1 : 0)} g`;
    case 'ml':
      if (quantity >= 1000) return `${number(quantity / 1000, 2)} l`;
      return quantity >= 10 && 0 === quantity % 10 ? `${number(quantity / 10, 0)} cl` : `${number(quantity, 1)} ml`;
    case 'cl':
      return quantity >= 100 ? `${number(quantity / 100, 2)} l` : `${number(quantity, 1)} cl`;
    case 'kg':
      if (quantity < 1) return quantityText(Math.round(quantity * 1000), 'g');
      return `${number(quantity, 2)} kg`;
    case 'l':
      if (quantity < 1) return quantityText(Math.round(quantity * 1000), 'ml');
      return `${number(quantity, 2)} ${unit}`;
    case 'portion':
      return `${number(quantity, 1)} ${quantity >= 2 ? 'portions' : 'portion'}`;
    default:
      return number(quantity, 2);
  }
}
