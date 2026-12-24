const NBSP = '\u00a0';

/**
 * French spacing: a question mark never starts a line alone, and a number stays
 * with its unit.
 */
export function typeset(text: string): string {
  return text
    .replace(/ ([?!:;»])/g, `${NBSP}$1`)
    .replace(/ × /g, `${NBSP}×${NBSP}`)
    .replace(/« /g, `«${NBSP}`)
    .replace(/(\d) (?=(?:kg|g|ml|cl|L|l|min|h|€|°C)(?![\p{L}\d]))/gu, `$1${NBSP}`);
}
