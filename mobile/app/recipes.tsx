import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { api } from '../src/api/client';
import type { InventoryIngredient, Recipe } from '../src/api/types';
import { Button, TextLink } from '../src/design/controls';
import { plateFor } from '../src/design/dishes';
import { BigTitle, Lead, Screen, SectionTitle, TopBar } from '../src/design/layout';
import { HeroPlate, Plate } from '../src/design/Plate';
import { corner, grounds, palette, type, type Ground } from '../src/design/tokens';
import { datedFoods, dishLine, listText, savedBy } from '../src/dinner/tonight';
import * as haptics from '../src/haptics';
import { proposalGround } from '../src/recipes/ideas';
import { useRecipes } from '../src/recipes/RecipeContext';

/** The most immediately cookable first. */
const ORDER = ['ready', 'safety_unknown', 'needs_reassociation', 'needs_shopping', 'incompatible'];

const TITLES: Record<number, string> = { 1: 'Un plat', 2: 'Deux plats', 3: 'Trois plats' };

export default function RecipeListScreen() {
  const router = useRouter();
  const { suggestion, lastRequest, generate } = useRecipes();
  /** Only for the deadlines: without them, the cards simply say less. */
  const [stock, setStock] = useState<InventoryIngredient[]>([]);

  useEffect(() => {
    let cancelled = false;

    api
      .inventory()
      .then(({ ingredients }) => {
        if (!cancelled) setStock(ingredients);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (!suggestion || 0 === suggestion.recipes.length) {
    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" />}
        top={<TopBar onPress={back} />}
        zone={
          <>
            <BigTitle ground="coral">{"Ces plats ne sont plus là"}</BigTitle>
            <Lead ground="coral">{"Je les garde jusqu'à la fermeture de l'application. J'en trouve d'autres en une minute."}</Lead>
          </>
        }
      >
        <Button label="Choisir mes envies" onPress={() => router.dismissTo('/cook')} />
      </Screen>
    );
  }

  const { recipes, rejected, requiredIngredient, desiredIngredients } = suggestion;
  const foods = datedFoods(stock, new Date());
  const rank = ({ plan, missingIngredients }: Recipe) =>
    ORDER.indexOf(plan.status) * 2 + (missingIngredients.some(({ essential }) => essential) ? 1 : 0);
  const sorted = recipes.map((recipe, index) => ({ recipe, index })).sort((a, b) => rank(a.recipe) - rank(b.recipe));
  const tonight = !lastRequest?.mealType || 'dinner' === lastRequest.mealType;

  return (
    <Screen
      ground="white"
      top={<TopBar onPress={back} />}
      zone={
        <>
          <BigTitle ground="white" small>
            {`${TITLES[recipes.length] ?? `${recipes.length} plats`} pour ${tonight ? 'ce\u00a0soir' : 'vous'}`}
          </BigTitle>
          {/* Ce que l'on a imposé, rappelé là où l'on en voit le résultat : sans
              cela, trois plats autour du même aliment ressemblent à une coïncidence. */}
          {requiredIngredient ? (
            <Lead ground="white">
              {`Autour de : ${requiredIngredient.label}${requiredIngredient.targetLabel ? ` (${requiredIngredient.targetLabel})` : ''}.`}
            </Lead>
          ) : null}

          {sorted.map(({ recipe, index }) => {
            const saved = savedBy(recipe, foods).saved.map(({ label }) => label);
            const used = new Set([...recipe.ingredientsFromInventory, ...recipe.stockConsumptionProposal].map(({ key }) => key));
            const wished = desiredIngredients.filter(({ key }) => used.has(key)).map(({ label }) => label);

            return (
              <Card
                key={index}
                ground={proposalGround(index)}
                recipe={recipe}
                note={
                  saved.length > 0
                    ? `Sauve : ${listText(saved)}`
                    : wished.length > 0
                      ? `Utilise aussi : ${listText(wished)}`
                      : null
                }
                onPress={() => router.push(`/recipe/${index}`)}
              />
            );
          })}

          {/* Une proposition qui disparaît sans explication ressemble à une panne.
              C'est au contraire un contrôle qui a fonctionné. */}
          {rejected.length > 0 ? (
            <View style={styles.rejected}>
              <SectionTitle>{1 === rejected.length ? 'Un plat écarté' : `${rejected.length} plats écartés`}</SectionTitle>
              {rejected.map(({ recipeName, reason }, position) => (
                <Text key={position} style={[type.body, styles.ink]}>
                  « {recipeName} » : {reason}
                </Text>
              ))}
            </View>
          ) : null}

          {null !== lastRequest ? (
            <Button
              label="Trois autres idées"
              kind="quiet"
              hint="Avec les mêmes envies"
              onPress={() => {
                haptics.tap();
                generate(lastRequest);
                router.dismissTo('/cook');
              }}
            />
          ) : null}
          <TextLink label="Changer mes envies" onPress={() => router.dismissTo('/cook')} />
        </>
      }
    />
  );
}

/** One idea: its plate, its name, how long, and what it saves. */
function Card({
  ground,
  recipe,
  note,
  onPress,
}: {
  ground: Ground;
  recipe: Recipe;
  note: string | null;
  onPress: () => void;
}) {
  const line = dishLine(recipe, true);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[recipe.recipeName, line, note].filter(Boolean).join('. ')}
      accessibilityHint="Ouvre la recette"
      style={({ pressed }) => [styles.card, { backgroundColor: pressed ? grounds[ground].shade : grounds[ground].base }]}
    >
      <Plate ground={ground} size={240} view="corner" {...plateFor(recipe)} style={styles.plate} />
      <Text style={[recipe.recipeName.length > 70 ? type.section : recipe.recipeName.length > 40 ? type.dialog : type.step, styles.name]}>{recipe.recipeName}</Text>
      <Text style={[type.label, styles.ink]}>{line}</Text>
      {null !== note ? <Text style={[type.label, styles.ink]}>{note}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  card: {
    minHeight: 268,
    paddingHorizontal: 24,
    paddingBottom: 20,
    // The name starts under the plate, however long it is.
    paddingTop: 128,
    justifyContent: 'flex-end',
    gap: 6,
    borderRadius: 30,
    overflow: 'hidden',
  },
  plate: { position: 'absolute', right: -58, top: -112 },
  name: { color: palette.ink },
  rejected: { padding: 20, gap: 6, borderRadius: corner.card, backgroundColor: palette.mist },
});
