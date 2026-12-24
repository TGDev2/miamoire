import { useRouter } from 'expo-router';
import React from 'react';

import { Button } from '../design/controls';
import { BigTitle, Lead, Screen, TopBar } from '../design/layout';
import { HeroPlate } from '../design/Plate';

/** The food left the cupboards since: a fact of a shared kitchen, not a breakdown. */
export function FoodGone() {
  const router = useRouter();

  return (
    <Screen
      ground="coral"
      hero={<HeroPlate ground="coral" />}
      top={<TopBar onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />}
      zone={
        <>
          <BigTitle ground="coral">{"Il n'est plus là"}</BigTitle>
          <Lead ground="coral">{"Quelqu'un du foyer l'a sans doute fini ou jeté entre-temps."}</Lead>
        </>
      }
    >
      <Button label="Voir mes placards" onPress={() => router.dismissTo('/(tabs)')} />
    </Screen>
  );
}
