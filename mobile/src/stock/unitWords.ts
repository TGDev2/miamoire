import type { ReferenceOption } from '../api/types.ts';

const COUNTED: Readonly<Record<string, string>> = { piece: "à l'unité", portion: 'en portions' };

/** « en g », « à l'unité », « en portions »: how one counts, after « Compté ». */
export const countedAs = <Option extends ReferenceOption>({ value, label }: Option) => ({
  value: value as Option['value'],
  label: COUNTED[value] ?? `en ${label}`,
});
