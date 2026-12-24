import type { Unit } from '../api/types.ts';
import { frenchNumber } from '../recipes/quantity.ts';
import { foodName } from '../recipes/foodName.ts';
import { fullDate } from '../stock/dates.ts';
import type { ShoppingSessionLine } from './ShoppingSessionContext';
import { countOf, dateIntentOf, isTouched, needsDecision, parseQuantity } from './triage.ts';

/** What a line still asks, one thing at a time, the most basic first. */
export type Ask = 'wait' | 'name' | 'place' | 'unit' | 'quantity';

export function askOf(line: ShoppingSessionLine): Ask | null {
  if (!line.resolution) return 'wait';

  const open = true === line.decided ? 'none' : line.resolution.decision;
  if ('unknown_food' === open || '' === line.name.trim()) return 'name';
  if ('fridge_or_freezer' === open) return 'place';
  if ('unit_mismatch' === open) return 'unit';

  return needsDecision(line) ? 'quantity' : null;
}

export const lineName = (line: ShoppingSessionLine) => foodName(line.name);

export function questionOf(line: ShoppingSessionLine, checking: boolean): string {
  switch (askOf(line)) {
    case 'wait':
      return checking ? 'Je regarde ce que c\'est' : "Je n'ai pas pu vérifier celui-là";
    case 'name':
      return "Et ça, c'est quoi ?";
    case 'place':
      return `${lineName(line)}, frigo ou congélateur ?`;
    case 'unit':
      return `${lineName(line)}, ça se compte comment ?`;
    case 'quantity':
      return `${lineName(line)}, combien dans un paquet ?`;
    default:
      return `${lineName(line)}, c'est noté`;
  }
}

const COUNT = ['Aucune', 'Une', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept', 'Huit', 'Neuf', 'Dix'];

export function basketTitle(questions: number): string {
  if (0 === questions) return 'Tout est prêt à ranger';
  return `${COUNT[questions] ?? questions} ${questions > 1 ? 'questions' : 'question'}, et c'est rangé`;
}

export const products = (count: number) => `${count} ${count > 1 ? 'produits' : 'produit'}`;

const SYMBOLS: Partial<Record<Unit, string>> = { piece: '', l: 'L' };

/** « 2 × 500 g », « 250 g », « 6 »: what enters the cupboards. */
export function lineAmount(line: ShoppingSessionLine): string {
  const each = parseQuantity(line.quantityPerPackage);
  const count = countOf(line);
  if (null === each) return count > 1 ? `${count}` : '';

  const unit = SYMBOLS[line.unit] ?? line.unit;
  if ('' === unit && 1 === each) return String(count);
  const one = `${frenchNumber(each)}${'' === unit ? '' : ` ${unit}${'portion' === unit && each >= 2 ? 's' : ''}`}`;

  return count > 1 ? `${count} × ${one}` : one;
}

/** Under a ready line: until when, and where the server took it from. */
export function lineDetail(line: ShoppingSessionLine, now: Date): string {
  const { expirationDate, estimateExpiration } = dateIntentOf(line);
  const estimate = line.resolution?.estimatedExpirationDate ?? null;
  const provenance = line.resolution?.provenance;
  const dates = (line.batches?.length ?? 0) > 1 ? `${line.batches?.length} dates` : null;

  return [
    dates ??
      (null !== expirationDate
        ? `avant le ${fullDate(expirationDate, now)}`
        : estimateExpiration && null !== estimate
          ? `vers le ${fullDate(estimate, now)}`
          : 'sans date'),
    'habit' === provenance?.package || ('habit' === provenance?.storage && !isTouched(line, 'storageLocation')) ? "comme d'habitude" : null,
  ]
    .filter(Boolean)
    .join(', ');
}
