import { daysUntil, isoDay, whenText } from '../dinner/tonight.ts';

/** What one says of a date: one written on the pack, « estimate it », or none at all. */
export interface DateAnswer {
  expirationDate: string | null;
  estimateExpiration: boolean;
}

/** One date, and how many packs carry it. */
export interface DatedPacks extends DateAnswer {
  id: number;
  /** As typed. */
  numberOfPackages: string;
}

export const NEAR_DATES = [
  { value: '3', label: '3 jours' },
  { value: '7', label: '1 semaine' },
  { value: '30', label: '1 mois' },
] as const;

export function inDays(count: number, now: Date): string {
  return isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + count));
}

/** The year only when the month alone could mean two of them. */
export function fullDate(iso: string, now: Date): string {
  const days = daysUntil(iso, now);
  const text = whenText(Math.max(7, days), iso).replace(' ', '\u00a0');

  return Math.abs(days) > 300 ? `${text} ${iso.slice(0, 4)}` : text;
}

/** The date as the sheet says it: « 29 décembre », « Vers le 13 janvier », « Sans date ». */
export function dateSentence({ expirationDate, estimateExpiration }: DateAnswer, estimate: string | null, now: Date): string {
  if (null !== expirationDate) return `Le ${fullDate(expirationDate, now)}`;
  if (!estimateExpiration) return 'Sans date';

  return null === estimate ? 'Je la calculerai' : `Vers le ${fullDate(estimate, now)}`;
}
