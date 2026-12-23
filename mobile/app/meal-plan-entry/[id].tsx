import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../../src/api/client';
import type { ConfirmationResponse, MealPlanEntry } from '../../src/api/types';
import { loadFailureText } from '../../src/api/loadFailure';
import { Breakdown, Waiting } from '../../src/design/states';
import { RecipeDetailView } from '../../src/recipes/RecipeDetailView';

/**
 * Une proposition de Cuisiner ajoutée au plan de repas sans jamais avoir été
 * enregistrée dans « Mes recettes » — son document vit dans l'entrée du plan
 * elle-même, pas ailleurs.
 */
export default function MealPlanEntryScreen() {
  const router = useRouter();
  const { id, start } = useLocalSearchParams<{ id: string; start?: string }>();

  const [entry, setEntry] = useState<MealPlanEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResponse | undefined>();
  const operationKey = useRef(`plan${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

  const load = useCallback(async () => {
    setError(null);
    try {
      setEntry(await api.mealPlanEntry(id));
    } catch (exception) {
      setError(loadFailureText(exception));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (!entry || !entry.recipe || !entry.plan) {
    return error ? (
      <Breakdown
        title="Impossible d'ouvrir ce repas"
        message={error}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/today'))}
        onRetry={() => void load()}
      />
    ) : (
      <Waiting />
    );
  }

  return (
    <RecipeDetailView
      recipe={entry.recipe}
      plan={entry.plan}
      operationKey={operationKey.current}
      confirmation={confirmation}
      onConfirmed={setConfirmation}
      savedId={null}
      onSavedChange={() => {}}
      mealPlanEntryId={entry.id}
      ground="yellow"
      start={'1' === start}
    />
  );
}
