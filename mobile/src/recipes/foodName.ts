import { fold } from '../design/foods.ts';

/** How it is kept or cut: the drawing, the steps and the stock already say it. */
const STATES = new Set(
  'a au aux de d en et la les ou un une environ frais fraiche fraiches surgele surgelee surgeles surgelees congele congelee congeles congelees decongeler ouvert ouverte ouverts entame entamee entames ferme fermee entier entiere entiers entieres tranche tranches des rondelle rondelles lamelle lamelles morceau morceaux pave paves cote cotes emince emincee eminces emincees hache hachee haches hachees rape rapee rapes rapees cube cubes filet filets piece pieces total chacun chacune g kg ml cl l'.split(
    ' ',
  ),
);

const isState = (note: string) =>
  fold(note)
    .split(/[^a-z]+/)
    .every((word) => '' === word || STATES.has(word));

/**
 * The name of a food in a recipe, without what the model adds to it: « Pomme de
 * terre (entier) (environ 600 g) - frais, ouvert » is a potato. Any other note
 * stays: « (sans lactose) » may be the reason it was bought.
 */
export function foodName(label: string): string {
  let name = label.trim();

  for (;;) {
    const note = name.match(/^(.+?)(?:\s+[-–]\s+([^()]+)|\s*\(([^()]*)\)|,\s*([^(),]+))$/);
    if (null === note || !isState(note[2] ?? note[3] ?? note[4])) return name;
    name = note[1].trim();
  }
}
