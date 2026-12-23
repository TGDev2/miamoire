/** « Vos trois plats sont prêts », with the number the server really kept. `null`: nothing to announce. */
export function ideasReadyText(count: number): string | null {
  if (count <= 0) return null;
  if (1 === count) return 'Votre plat est prêt';

  const words: Record<number, string> = { 2: 'deux', 3: 'trois' };
  return `Vos ${words[count] ?? count} plats sont prêts`;
}
