/**
 * Les durées écrites dans le texte d'une étape.
 *
 * TypeScript pur, sans React Native ni Expo : testé directement par `node:test`.
 *
 * Reconnaît, en français : `10 min`, `10 minutes`, `2 heures`, `1 h 30`, `1h30`,
 * `1 min 30`, `30 secondes`, `3 à 4 minutes`, `3-4 min`. Le « s » seul n'est pas une
 * seconde (« 2 s » est trop ambigu). Une température, un poids, une cuillère, un nombre
 * de personnes ou un nombre seul ne sont jamais des durées : seule une unité de temps
 * en fait une.
 */

export interface FoundDuration {
  /** Borne basse, en secondes (égale à `maxSeconds` hors fourchette). */
  minSeconds: number;
  /** Borne haute, en secondes. */
  maxSeconds: number;
  /** Le fragment du texte d'où la durée est lue. */
  text: string;
  /** Position du fragment dans le texte. */
  index: number;
}

const NUMBER = String.raw`\d+(?:[.,]\d+)?`;
const SPACE = String.raw`[\s\u00a0]`;
/** Une unité entière : jamais suivie d'une lettre (« minuteur », « hache »). */
const UNIT = String.raw`(heures?|h|minutes?|mins?|secondes?)(?!\p{L})`;
const DURATION = new RegExp(
  String.raw`(?<![\p{L}\d.,])(${NUMBER})(?:${SPACE}*(?:à|-|–)${SPACE}*(${NUMBER}))?${SPACE}*${UNIT}`,
  'giu',
);

/**
 * Le complément d'une heure ou d'une minute : « 1 h 30 », « 1 h 30 min », « 1 min 30 »,
 * « 1 min 30 secondes ». Un mot peut suivre (« 1 min 30 de chaque côté »), pas une décimale ni
 * un chiffre de plus ; au plus 59.
 */
const EXTRA = new RegExp(
  String.raw`^${SPACE}*(\d{1,2})(?:${SPACE}*(?:minutes?|mins?|secondes?)(?!\p{L}))?(?![\p{L}\d°]|[.,]\d)`,
  'u',
);

function toSeconds(value: number, unit: string): number {
  const lower = unit.toLowerCase();
  if (lower.startsWith('h')) {
    return value * 3600;
  }
  if (lower.startsWith('s')) {
    return value;
  }

  return value * 60;
}

function toNumber(value: string): number {
  return Number.parseFloat(value.replace(',', '.'));
}

/** Chaque durée du texte, dans l'ordre où elle est écrite. `[]` sans durée. */
export function parseDurations(text: string): FoundDuration[] {
  const source = String(text ?? '');
  const found: FoundDuration[] = [];
  const pattern = new RegExp(DURATION.source, DURATION.flags);

  for (let match = pattern.exec(source); null !== match; match = pattern.exec(source)) {
    const [fragment, from, to, unit] = match;
    const hours = unit.toLowerCase().startsWith('h');
    let length = fragment.length;
    let minSeconds = toSeconds(toNumber(from), unit);
    let maxSeconds = to === undefined ? minSeconds : toSeconds(toNumber(to), unit);

    // « 1 h 30 » = 1 h 30 min ; « 1 min 30 » = 1 min 30 s. Pas de complément après une fourchette,
    // ni après des secondes.
    const isMinutes = !hours && unit.toLowerCase().startsWith('m');
    if (to === undefined && (hours || isMinutes)) {
      const extra = EXTRA.exec(source.slice(match.index + length));
      if (null !== extra && Number.parseInt(extra[1], 10) < 60) {
        const added = Number.parseInt(extra[1], 10) * (hours ? 60 : 1);
        minSeconds += added;
        maxSeconds += added;
        length += extra[0].length;
      }
    }

    found.push({
      minSeconds,
      maxSeconds,
      text: source.slice(match.index, match.index + length),
      index: match.index,
    });
    pattern.lastIndex = match.index + length;
  }

  return found;
}
