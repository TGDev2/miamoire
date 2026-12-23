import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';

import type { ConfirmationResponse } from '../../src/api/types';
import { groundFor } from '../../src/design/dishes';
import { useDinner } from '../../src/dinner/DinnerContext';
import { RecipeDetailView } from '../../src/recipes/RecipeDetailView';
import { RecipeGone } from '../../src/recipes/RecipeGone';

/**
 * One of tonight's ideas. The operation key is built on the evening and the
 * idea: two phones that both say « c'est mangé » take the food out once.
 */
export default function DinnerRecipeScreen() {
  const router = useRouter();
  const { index, start } = useLocalSearchParams<{ index: string; start?: string }>();
  const { dinner } = useDinner();

  // Held as it was on opening: once eaten, the evening has no ideas left, and the
  // page must not vanish under the person who is reading it.
  const [opened] = useState(() => {
    const place = dinner?.ideas.findIndex((idea) => String(idea.index) === index) ?? -1;
    return null === dinner || null === dinner.id || place < 0 ? null : { id: dinner.id, place, idea: dinner.ideas[place] };
  });
  const [confirmation, setConfirmation] = useState<ConfirmationResponse | undefined>();
  const [savedId, setSavedId] = useState<string | null>(null);

  if (null === opened) {
    return <RecipeGone action="Voir le plat du soir" onAction={() => router.replace('/today')} />;
  }

  const { recipe } = opened.idea;

  return (
    <RecipeDetailView
      recipe={recipe}
      plan={recipe.plan}
      operationKey={`dinner-${opened.id}-${opened.idea.index}`}
      confirmation={confirmation}
      onConfirmed={setConfirmation}
      savedId={savedId}
      onSavedChange={setSavedId}
      ground={groundFor(opened.place)}
      dinner
      start={'1' === start}
    />
  );
}
