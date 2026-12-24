import { fold } from '../design/foods.ts';

/** In every kitchen, or in every hand: naming them hides the one that matters. */
const OBVIOUS =
  /\b(couteaux?|planches?|cuilleres?|fourchettes?|spatules?|assiettes?|bols?|saladiers?|economes?|eplucheurs?|fouets?|verres?|balances?|maniques?|louches?|plats? de service|papier|essuie-tout|torchons?|ciseaux)\b/;

const SHOWN = 3;

/** What to take out before starting, three things at most: « Cocotte, passoire ». */
export function utensilsText(utensils: readonly string[] | undefined): string {
  const text = (utensils ?? [])
    .filter((name) => !OBVIOUS.test(fold(name)))
    .slice(0, SHOWN)
    // The steps say how hot, at the moment it matters.
    .map((name) => name.replace(/\s+à \d+ ?°.*$/, ''))
    .join(', ');

  return text.charAt(0).toUpperCase() + text.slice(1);
}
