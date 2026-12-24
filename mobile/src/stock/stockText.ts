import type { StockItem, StockMovement, StorageLocation } from '../api/types.ts';
import { deadlineOf } from '../deadline.ts';
import { fold } from '../design/foods.ts';
import { inSentence, whenText as spokenDay } from '../dinner/tonight.ts';
import { foodName } from '../recipes/foodName.ts';
import { frenchNumber } from '../recipes/quantity.ts';

/** « 1er janvier » stays on one line. */
const whenText = (days: number, iso: string) => spokenDay(days, iso).replace(/(\d|er) /, '$1\u00a0');

/** Up to there, a food goes to the front of the cupboards. */
const FIRST_DAYS = 14;
const PLATES = 3;

const PLACES: Record<StorageLocation, { short: string; at: string }> = {
  fridge: { short: 'frigo', at: 'au frigo' },
  pantry: { short: 'placard', at: 'dans le placard' },
  freezer: { short: 'congélateur', at: 'au congélateur' },
};

export const placeName = (location: StorageLocation) => PLACES[location]?.short ?? '';

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** « Au frigo », « Dans le placard ». */
export const placeAt = (location: StorageLocation) => capital(PLACES[location]?.at ?? '');

type Counted = Pick<StockItem, 'displayQuantity' | 'displayUnit' | 'quantityIsEstimated'>;

/** « 200 g », « environ 6,75 kg », « 3 portions », and « 5 » for what is counted. */
export function amountText({ displayQuantity, displayUnit, quantityIsEstimated }: Counted): string {
  const unit = displayUnit.toLowerCase();
  const plural = displayQuantity >= 2 && /^[a-zéè]{4,}$/.test(unit) && !unit.endsWith('s') ? 's' : '';
  const shown = /^(unités?|pièces?|piece)$/.test(unit) ? '' : ` ${/^[a-z]{1,2}$/.test(unit) ? unit : `${unit}${plural}`}`;

  return `${quantityIsEstimated ? 'environ ' : ''}${frenchNumber(displayQuantity)}${shown}`;
}

/** A month, with its year when it is not this one. */
function monthText(iso: string, now: Date): string {
  const [year, month] = iso.slice(0, 10).split('-').map(Number);
  const name = new Date(year, month - 1, 15).toLocaleDateString('fr-FR', { month: 'long' });

  return year === now.getFullYear() ? name : `${name} ${year}`;
}

const FAR_DAYS = 45;

/** The date of a food, at the end of its row. An estimate says so: « vers le 13 janvier ». */
export function dateText(item: StockItem, now: Date): { text: string; pressing: boolean } {
  if (item.spice) return { text: item.spice.levelLabel.toLowerCase(), pressing: 'empty' === item.spice.level };

  const { days, date, estimated, basis } = deadlineOf(item);
  if (null === days || null === date) return { text: '', pressing: false };
  // In the freezer the date is about taste: it never presses.
  if ('frozen' === basis) return { text: days < 0 ? 'depuis longtemps' : `avant ${monthText(date, now)}`, pressing: false };
  if (days >= FAR_DAYS) return { text: monthText(date, now), pressing: false };

  const when = whenText(days, date);
  const about = estimated && days > 1 ? (/^\d/.test(when) ? 'vers le ' : 'vers ') : '';

  return { text: `${about}${when}`, pressing: days <= 3 };
}

export interface StockGroup {
  title: string;
  data: StockItem[];
}

const GROUPS = ['Date passée', 'Cette semaine', 'Ce mois-ci', 'Plus tard', 'Au congélateur', 'Sans date', 'Épices'] as const;

function groupOf(item: StockItem): (typeof GROUPS)[number] {
  if (item.spice) return 'Épices';
  const { days, basis } = deadlineOf(item);
  if ('frozen' === basis) return 'Au congélateur';
  if (null === days) return 'Sans date';
  if (days < 0) return 'Date passée';
  if (days <= 7) return 'Cette semaine';

  return days <= 31 ? 'Ce mois-ci' : 'Plus tard';
}

const byDeadline = (a: StockItem, b: StockItem) =>
  (deadlineOf(a).days ?? Infinity) - (deadlineOf(b).days ?? Infinity) || nameOf(a).localeCompare(nameOf(b), 'fr');

const byName = (a: StockItem, b: StockItem) => nameOf(a).localeCompare(nameOf(b), 'fr');

export const nameOf = (item: StockItem) => foodName(item.variant.culinaryLabel);

/** Its shape, when it says something the name does not: two chickens may differ only by it. */
function shapeOf({ variant }: StockItem): string | null {
  const label = variant.cutLabel?.toLowerCase() ?? null;
  if (null === label || 'whole' === variant.cut) return null;
  const said = fold(nameOf({ variant } as StockItem));

  return fold(label).split(/[^a-z]+/).some((word) => word.length > 3 && said.includes(word)) ? null : label;
}

/** Everything, from what presses to what waits. What has no deadline is found by its name. */
export function groupStock(items: readonly StockItem[]): StockGroup[] {
  return GROUPS.map((title) => ({
    title,
    data: items.filter((item) => groupOf(item) === title).sort(['Au congélateur', 'Sans date', 'Épices'].includes(title) ? byName : byDeadline),
  })).filter(({ data }) => data.length > 0);
}

/** The plates at the top: what to eat first, when something has a near deadline. Never what is past its date: it is to look at, not to eat. */
export function eatFirst(items: readonly StockItem[]): StockItem[] {
  return items
    .filter((item) => {
      const { days, basis } = deadlineOf(item);
      return !item.spice && 'frozen' !== basis && null !== days && days >= 0 && days <= FIRST_DAYS;
    })
    .sort(byDeadline)
    .slice(0, PLATES);
}

/** Foods past their date, for what is said when no plate is shown. */
export const pastDate = (items: readonly StockItem[]) => items.filter((item) => 'Date passée' === groupOf(item)).length;

/** How many foods fall due on each of the next seven days; `null` when the week is empty. */
export function weekAhead(items: readonly StockItem[]): number[] | null {
  const counts = Array.from({ length: 7 }, (_, day) => items.filter((item) => isDueOn(item, day)).length);
  return counts.some((count) => count > 0) ? counts : null;
}

export function isDueOn(item: StockItem, day: number): boolean {
  const { days, basis } = deadlineOf(item);
  return !item.spice && 'frozen' !== basis && days === day;
}

export interface StockFilter {
  needle: string;
  location: string | null;
  day: number | null;
}

export function matches(item: StockItem, { needle, location, day }: StockFilter): boolean {
  if (null !== day && !isDueOn(item, day)) return false;
  if (null !== location && item.storageLocation !== location) return false;

  const wanted = fold(needle.trim());
  return '' === wanted || [nameOf(item), item.variant.name, item.variant.brand ?? ''].some((name) => fold(name).includes(wanted));
}

/** Under the name, in a list: how much, where, and what an open pack changes. */
export function rowDetail(item: StockItem, grouped = false): string {
  return [
    item.spice ? null : amountText(item),
    grouped && 'freezer' === item.storageLocation ? null : placeName(item.storageLocation),
    // A jar in use is open: its level says the rest.
    item.isOpened && !item.spice ? 'entamé' : null,
    shapeOf(item),
  ]
    .filter(Boolean)
    .join(', ');
}

const plain = (iso: string) => {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return `${1 === day ? '1er' : day} ${new Date(year, month - 1, day).toLocaleDateString('fr-FR', { month: 'long' })}`;
};

const JAR: Readonly<Record<string, string>> = {
  full: 'plein',
  three_quarters: 'plein aux trois quarts',
  half: 'à moitié plein',
  quarter: 'plein au quart',
  almost_empty: 'presque vide',
  empty: 'vide',
};

/** The one or two sentences under the name of a food: what there is, and until when. */
export function describe(item: StockItem, now: Date): string {
  const at = PLACES[item.storageLocation]?.at ?? '';
  const { days, date, estimated, basis } = deadlineOf(item);
  if (item.spice) return `Pot ${JAR[item.spice.level] ?? ''}, ${at}.`;

  // Sixteen pieces in sixteen packs are sixteen pieces.
  const packs = item.packages.length > 1 && !item.isDiscreteUnit ? `, en ${item.packages.length} exemplaires${item.isOpened ? ' dont un entamé' : ''}` : item.isOpened ? ', entamé' : '';
  const what = `${amountText(item)} ${at}`;
  const start = capital(what);

  if ('frozen' === basis) {
    const since = null === item.frozenAt ? '' : ` depuis le ${plain(item.frozenAt)}`;
    const best = null === date ? '' : null !== days && days < 0 ? ' Le goût a pu baisser, mais il reste sain.' : ` Meilleur avant ${monthText(date, now)}, et sain après.`;
    return `${start}${since}${packs}.${best}`;
  }
  if (null === days || null === date) return `${start}${packs}. Sans date.`;
  if (days < 0) {
    return estimated
      ? `${start}${packs}. D'après mon estimation, il est trop tard : fiez-vous à son aspect et à son odeur.`
      : `${start}${packs}. La date est dépassée depuis le ${plain(date)}.`;
  }

  const until = days >= FAR_DAYS ? `avant ${monthText(date, now)}` : days < 7 ? whenText(days, date) : `avant le ${whenText(days, date)}`;
  const verb = 'thawed' === basis ? 'décongelé, à manger ' : 'after_opening' === basis ? 'à finir ' : 'à manger ';
  const doubt = estimated ? ' La date est une estimation : fiez-vous aussi à son aspect.' : '';

  return `${start}${packs}, ${verb}${until}.${doubt}`;
}

const SIGNS = { more: '+', less: '−' } as const;

/** What the server notes by itself, in one word. Any other reason is worth reading. */
const DONE: Readonly<Record<string, string>> = {
  'Ajout au stock': 'Rangé',
  Réapprovisionnement: 'Ajouté',
  Consommation: 'Mangé',
  'Tout consommé': 'Fini',
  'Correction manuelle': 'Corrigé',
  'Passé au congélateur': 'Congelé',
  'Sorti du congélateur': 'Décongelé',
  'Produit jeté': 'Jeté',
  'Lot archivé': 'Mis de côté',
  'Archivé depuis la fiche': 'Mis de côté',
};
const KIND = { addition: 'Ajouté', consumption: 'Utilisé', correction: 'Corrigé', deletion: 'Jeté' } as const;

/** A line of the history: what changed, who did it, what was left. */
export function movementText(movement: StockMovement): { change: string; title: string; detail: string; lost: boolean } {
  const { quantity, unit, remainingAfter, author, reason, type } = movement;
  const measure = (count: number) => ('piece' === unit ? '' : 'portion' === unit ? ` portion${count >= 2 ? 's' : ''}` : ` ${unit}`);
  const said = null === reason ? undefined : DONE[reason];
  const dish = 'consumption' === type ? (reason?.match(/^Recette\s*:\s*(.+)$/)?.[1] ?? null) : null;
  const lost = 'deletion' === type && quantity < 0;
  const day = new Date(movement.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  return {
    change: 0 === quantity ? '' : `${quantity > 0 ? SIGNS.more : SIGNS.less} ${frenchNumber(Math.abs(quantity))}${measure(Math.abs(quantity))}`,
    title: [null !== dish ? 'Cuisiné' : (said ?? KIND[type]), author ? `par ${author}` : null].filter(Boolean).join(' '),
    detail: [dish ?? (undefined === said ? reason : null), day, remainingAfter > 0 ? `il en restait ${frenchNumber(remainingAfter)}${measure(remainingAfter)}` : "il n'en restait plus"]
      .filter(Boolean)
      .join(', '),
    lost,
  };
}

/** « Un quart », « La moitié » of what is left, in the unit of the food. */
export function shareOf(item: Pick<StockItem, 'remainingQuantity' | 'isDiscreteUnit'>, ratio: number): number {
  const part = item.remainingQuantity * ratio;
  return item.isDiscreteUnit ? Math.max(1, Math.round(part)) : Math.round(part * 100) / 100;
}

/** The food in the middle of a sentence. */
export const nameInSentence = (item: StockItem) => inSentence(nameOf(item));

/** These keep their « de »: « de haricots », but « d'huile ». */
const HARD_H = /^h(?:aricot|areng|omard|oumous|achis|addock|alva|uit)/;

/** « de pommes de terre », « d'huile d'olive ». */
export function ofFood(name: string): string {
  const said = fold(name);
  return /^[aeiouyœæ]/.test(said) || (said.startsWith('h') && !HARD_H.test(said)) ? `d'${name}` : `de ${name}`;
}

/**
 * « One less »: one of what is counted, else one pack, the open one first. A box of
 * six eggs loses an egg, not the box.
 */
export function oneLess(item: Pick<StockItem, 'isDiscreteUnit' | 'openPackageQuantity' | 'packageSize' | 'remainingQuantity' | 'displayQuantity'>): {
  request: { mode: 'units'; delta: number } | { mode: 'package' };
  /** What the list shows meanwhile. */
  displayed: number;
} {
  const { isDiscreteUnit, openPackageQuantity, packageSize, remainingQuantity, displayQuantity } = item;
  const taken = Math.min(remainingQuantity, isDiscreteUnit ? 1 : (openPackageQuantity ?? packageSize));
  const share = remainingQuantity > 0 ? taken / remainingQuantity : 1;

  return {
    request: isDiscreteUnit ? { mode: 'units', delta: -1 } : { mode: 'package' },
    displayed: Math.round(displayQuantity * (1 - share) * 1000) / 1000,
  };
}
