import type { InventoryIngredient, Priority } from '../api/types.ts';
import { quantityText } from './quantity.ts';

export const MAX_TO_FINISH = 3;

export type Share = 'any' | 'package' | 'half' | 'all' | 'exact';

/**
 * How much of a food one can ask the dishes to use, in one tap. « Peu importe »
 * constrains nothing: it is the default, and the only choice that never makes
 * the server set a dish aside for lack of quantity.
 */
export function sharesFor({ quantity, unit, packaging }: InventoryIngredient): Array<{ value: Share; label: string }> {
  return [
    { value: 'any', label: 'Peu importe' },
    ...(null !== packaging && packaging.count > 1
      ? [{ value: 'package' as const, label: `Un paquet (${quantityText(packaging.size, packaging.unit)})` }]
      : []),
    ...('piece' === unit && quantity < 2 ? [] : [{ value: 'half' as const, label: 'La moitié' }]),
    { value: 'all', label: 'Tout' },
    { value: 'exact', label: 'Précisément' },
  ];
}

export function priorityFor({ key, quantity, unit }: InventoryIngredient, share: Exclude<Share, 'exact'>): Priority {
  switch (share) {
    case 'package':
      return { key, packages: 1 };
    case 'half':
      return { key, quantity: 'piece' === unit ? Math.ceil(quantity / 2) : Math.round(quantity * 500) / 1000, unit };
    case 'all':
      return { key, quantity, unit };
    default:
      return { key };
  }
}

/** What was typed, or no constraint while it is not a quantity yet. */
export function exactPriority({ key, unit }: InventoryIngredient, typed: string): Priority {
  const value = Number(typed.trim().replace(',', '.'));
  return '' !== typed.trim() && Number.isFinite(value) && value > 0 ? { key, quantity: value, unit } : { key };
}

/** « Épinards (200 g) », « Riz (1 paquet) », « Crème ». */
export function priorityText({ label, unit }: InventoryIngredient, { quantity, packages }: Priority): string {
  if (undefined !== packages) return `${label} (${packages} ${packages > 1 ? 'paquets' : 'paquet'})`;
  return undefined === quantity ? label : `${label} (${quantityText(quantity, unit)})`;
}

/**
 * In the order they get lost, as in the inventory sent to the model: what presses
 * or is open, then what is fresh, then the rest. A search looks everywhere.
 */
export function finishSections(ingredients: InventoryIngredient[], search: string) {
  const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const needle = fold(search.trim());
  const matching = ingredients.filter(({ label }) => fold(label).includes(needle));
  const presses = ({ expiresSoon, alreadyOpened }: InventoryIngredient) => expiresSoon || alreadyOpened;

  return [
    { title: 'Ça presse', data: matching.filter(presses) },
    { title: 'Produits frais', data: matching.filter((food) => !presses(food) && food.perishable) },
    { title: 'Le reste', data: matching.filter((food) => !presses(food) && !food.perishable) },
  ].filter(({ data }) => data.length > 0);
}
