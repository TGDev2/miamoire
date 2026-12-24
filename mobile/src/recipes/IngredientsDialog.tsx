import React from 'react';

import type { Recipe } from '../api/types';
import { Button } from '../design/controls';
import { artFor } from '../design/foods';
import { Dialog, FoodRow } from '../design/layout';
import { spiceSection } from '../spices/spiceDisplay';
import { foodName } from './foodName';
import { quantityText } from './quantity';

/** What goes in, within reach of the stove without leaving the step. */
export function IngredientsDialog({ recipe, visible, onDismiss }: { recipe: Recipe; visible: boolean; onDismiss: () => void }) {
  const title = `Pour ${recipe.servings} ${recipe.servings > 1 ? 'personnes' : 'personne'}`;

  return (
    <Dialog visible={visible} title={title} onDismiss={onDismiss}>
      {recipe.ingredientsFromInventory.map((line) => (
        <FoodRow
          key={`stock-${line.key}`}
          food={artFor(line.label)}
          title={foodName(line.label)}
          trailing={quantityText(line.quantity, line.unit)}
        />
      ))}
      {/* Bought since, perhaps: one still has to know how much goes in. */}
      {recipe.missingIngredients.map((line, position) => (
        <FoodRow
          key={`missing-${position}`}
          food={artFor(line.label)}
          title={foodName(line.label)}
          detail="Absent de vos placards"
          trailing={quantityText(line.quantity, line.unit)}
        />
      ))}
      {spiceSection(recipe, null).map((line, position) => (
        <FoodRow key={`spice-${position}`} food="spice" title={line.label} trailing={line.dose || undefined} />
      ))}
      <Button label="Fermer" kind="quiet" onPress={onDismiss} />
    </Dialog>
  );
}
