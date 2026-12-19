import type { DietaryExclusion, ExclusionSeverity } from '../api/types';

/**
 * Un geste du Profil sur les exclusions alimentaires, appliqué à la liste relue
 * du serveur juste avant l'envoi : une exclusion ajoutée depuis un autre
 * téléphone n'est ainsi jamais effacée. Pure: no value import from Expo or React.
 *
 * `add` is an addition (chip or free entry): on a label already present it keeps the
 * stricter severity. `put` is the explicit severity choice: it always replaces.
 */
export type ExclusionChange =
  | { kind: 'add'; label: string; severity: ExclusionSeverity }
  | { kind: 'put'; label: string; severity: ExclusionSeverity }
  | { kind: 'remove'; label: string };

const STRICTNESS: Record<ExclusionSeverity, number> = { preference: 0, diet: 1, allergy: 2 };

function stricter(a: ExclusionSeverity, b: ExclusionSeverity): ExclusionSeverity {
  return STRICTNESS[b] > STRICTNESS[a] ? b : a;
}

/** French label of a severity, as shown on the Profile screen. */
export function exclusionSeverityLabel(severity: ExclusionSeverity): string {
  return severity === 'allergy' ? 'Allergie stricte' : severity === 'diet' ? 'Régime' : 'Préférence';
}

function findByLabel(current: DietaryExclusion[], label: string): number {
  return current.findIndex((exclusion) => exclusion.label.trim() === label);
}

/**
 * Applies one change to `current` and returns a new list; `current` is never modified.
 *
 * `put` and `add` add an absent exclusion at the end; on a present label, `put` sets the
 * severity and `add` keeps the stricter of the two, in place (display order never moves).
 * Labels are compared and stored without surrounding spaces; a blank label changes nothing.
 */
export function applyExclusionChange(
  current: DietaryExclusion[],
  change: ExclusionChange,
): DietaryExclusion[] {
  const label = change.label.trim();

  if ('remove' === change.kind) {
    return current.filter((exclusion) => exclusion.label.trim() !== label);
  }

  if ('' === label) return [...current];

  const index = findByLabel(current, label);
  if (-1 === index) return [...current, { label, severity: change.severity }];

  const severity = 'add' === change.kind ? stricter(current[index].severity, change.severity) : change.severity;

  return current.map((exclusion, position) => (position === index ? { ...exclusion, severity } : exclusion));
}

/**
 * The message to show after an `add` on a label already in `current` (the reread list),
 * or `null` when there is nothing to say (put, remove, absent or blank label).
 */
export function exclusionAddNotice(current: DietaryExclusion[], change: ExclusionChange): string | null {
  if ('add' !== change.kind) return null;

  const label = change.label.trim();
  if ('' === label) return null;

  const index = findByLabel(current, label);
  if (-1 === index) return null;

  const existing = current[index];
  const kept = stricter(existing.severity, change.severity);
  if (kept === existing.severity) {
    return `« ${existing.label} » est déjà dans la liste en ${exclusionSeverityLabel(kept)} : rien n'a changé.`;
  }

  return `« ${existing.label} » était déjà dans la liste en ${exclusionSeverityLabel(existing.severity)} : elle passe en ${exclusionSeverityLabel(kept)}.`;
}
