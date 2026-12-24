import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';

import { proposalGround } from '../../src/recipes/ideas';
import { useRecipes } from '../../src/recipes/RecipeContext';
import { RecipeDetailView } from '../../src/recipes/RecipeDetailView';
import { RecipeGone } from '../../src/recipes/RecipeGone';

/**
 * Une proposition de la dernière génération.
 *
 * Tout l'affichage vit dans `RecipeDetailView`, partagé avec les recettes
 * enregistrées. Cet écran n'apporte que la source : quelle recette, et où vit
 * son état.
 *
 * L'enregistrement est tenu par le contexte et non par un `useState` local : revenir
 * sur la page proposerait sinon de garder la recette une seconde fois.
 */
export default function RecipeDetailScreen() {
  const router = useRouter();
  const { index } = useLocalSearchParams<{ index: string }>();
  const {
    suggestion,
    operationKeyFor,
    savedIdFor,
    rememberSaved,
  } = useRecipes();

  const position = Number(index);
  const recipe = suggestion?.recipes[position];

  if (!recipe) {
    return <RecipeGone action="Choisir mes envies" onAction={() => router.replace('/cook')} />;
  }

  return (
    <RecipeDetailView
      recipe={recipe}
      plan={recipe.plan}
      operationKey={operationKeyFor(position)}
      savedId={savedIdFor(position)}
      onSavedChange={(id) => rememberSaved(position, id)}
      ground={proposalGround(position)}
    />
  );
}
