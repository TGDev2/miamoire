import type { DietaryExclusion, ExclusionSeverity } from '../api/types';

/**
 * Un geste du Profil sur les exclusions alimentaires, appliqué à la liste relue
 * du serveur juste avant l'envoi : une exclusion ajoutée depuis un autre
 * téléphone n'est ainsi jamais effacée. Pure: no value import from Expo or React.
 */
export type ExclusionChange =
  | { kind: 'put'; label: string; severity: ExclusionSeverity }
  | { kind: 'remove'; label: string };

/**
 * Applies one change to `current` and returns a new list; `current` is never modified.
 *
 * `put` adds an absent exclusion at the end, or changes the severity of the one with
 * the same label in place (display order never moves). Labels are compared and stored
 * without surrounding spaces; a blank label changes nothing.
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

  const index = current.findIndex((exclusion) => exclusion.label.trim() === label);
  if (-1 === index) return [...current, { label, severity: change.severity }];

  return current.map((exclusion, position) =>
    position === index ? { ...exclusion, severity: change.severity } : exclusion,
  );
}
