import { useRouter } from 'expo-router';
import React from 'react';

import { Button } from '../design/controls';
import { BigTitle, Lead, Screen, TopBar } from '../design/layout';
import { HeroPlate } from '../design/Plate';

/** The recipe is no longer there: a fact, not a breakdown, and somewhere to go. */
export function RecipeGone({ action, onAction }: { action: string; onAction: () => void }) {
  const router = useRouter();

  return (
    <Screen
      ground="coral"
      hero={<HeroPlate ground="coral" broken />}
      top={<TopBar onPress={() => (router.canGoBack() ? router.back() : router.replace('/today'))} />}
      zone={
        <>
          <BigTitle ground="coral">{"Cette recette n'est plus là"}</BigTitle>
          <Lead ground="coral">Elle a été retirée, peut-être depuis un autre téléphone du foyer.</Lead>
        </>
      }
    >
      <Button label={action} onPress={onAction} />
      <Button label="Mes recettes" kind="quiet" onPress={() => router.push('/saved')} />
    </Screen>
  );
}
