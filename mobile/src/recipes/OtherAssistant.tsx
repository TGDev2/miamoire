import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { loadFailureText } from '../api/loadFailure';
import type { RecipeRequestBody } from '../api/types';
import { Button } from '../design/controls';
import { Dialog, Lead, Notice } from '../design/layout';
import * as haptics from '../haptics';
import { useSession } from '../session/SessionContext';
import { sharePrompt } from './exportPrompt';

/**
 * The way round when the recipe service is down or its quota spent: hand the
 * cupboards to another assistant, then bring its answer back.
 */
export function OtherAssistant({
  visible,
  onDismiss,
  request,
}: {
  visible: boolean;
  onDismiss: () => void;
  /** The wishes already chosen; without them, a dinner for everyone. */
  request?: RecipeRequestBody;
}) {
  const router = useRouter();
  const { household } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function share() {
    haptics.tap();
    setBusy(true);
    setError(null);
    try {
      await sharePrompt(
        request ?? {
          people: Math.max(1, household?.members.length ?? 2),
          mealType: 'dinner',
          equipment: [],
          exclusions: [],
          allowExtraIngredients: false,
        },
      );
    } catch (exception) {
      setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog visible={visible} title="Demander à un autre assistant" onDismiss={onDismiss}>
      <Lead ground="white">
        {
          "Envoyez-lui le contenu de vos placards, copiez sa réponse en entier, puis collez-la ici. Ce que vous ne mangez pas en est déjà retiré, et sa recette sera vérifiée comme les autres."
        }
      </Lead>
      {null !== error ? <Notice>{error}</Notice> : null}
      <Button label="Partager mes placards" picto="share" onPress={() => void share()} loading={busy} />
      <Button
        label="Coller sa réponse"
        kind="quiet"
        onPress={() => {
          onDismiss();
          router.push('/recipe-import');
        }}
      />
    </Dialog>
  );
}
