import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import type { InventorySummary, Priority, Reference } from '../src/api/types';
import { Button, Choices, Counter, TextLink, Toggle } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../src/design/layout';
import { HeroPlate } from '../src/design/Plate';
import { Breakdown, Searching, Waiting } from '../src/design/states';
import * as haptics from '../src/haptics';
import { FinishPicker } from '../src/recipes/FinishPicker';
import { priorityText } from '../src/recipes/finish';
import { OtherAssistant } from '../src/recipes/OtherAssistant';
import { defaultPreferences, readPreferences, writePreferences, type CookPreferences } from '../src/recipes/preferences';
import { useRecipes, type GenerationRequest } from '../src/recipes/RecipeContext';
import { useSession } from '../src/session/SessionContext';

const TIMES = [
  { value: '15', label: '15 min' },
  { value: '30', label: '30 min' },
  { value: '45', label: '45 min' },
  { value: '60', label: '1 h' },
  { value: '90', label: '1 h 30' },
];

/** « Féculent » as the end of « il me faut … »; an unknown group keeps the server's word. */
const GROUP_WORDS: Record<string, string> = { starch: 'Un féculent', vegetable: 'Un légume', protein: 'Une protéine' };

/**
 * Mes envies: what the three dishes must look like. Everything is optional and
 * kept from one evening to the next, except the foods to finish: they name lots
 * of a stock that moves.
 */
export default function CookScreen() {
  const router = useRouter();
  const { household } = useSession();
  const members = household?.members.length ?? 0;

  const [reference, setReference] = useState<Reference | null>(null);
  const [inventory, setInventory] = useState<InventorySummary | null>(null);
  const [settings, setSettings] = useState<CookPreferences>(() => defaultPreferences(members));
  const [priorities, setPriorities] = useState<Priority[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [askingElsewhere, setAskingElsewhere] = useState(false);

  const { generation, elapsed, generate, cancelGeneration, acknowledgeGeneration } = useRecipes();
  const { people, mealType, mealTemperature, maxMinutes, equipment, foodGroups, allowExtra } = settings;

  /** Un réglage change : il s'applique et il est retenu, dans le même geste. */
  const update = useCallback((patch: Partial<CookPreferences>) => {
    haptics.select();
    setSettings((current) => {
      const next = { ...current, ...patch };
      void writePreferences(next);
      return next;
    });
  }, []);

  /** Ne relire le disque qu'une fois : ensuite, l'écran fait foi. */
  const restored = useRef(false);
  /** « En cuisiner ce soir », from the page of a food: chosen once, then one may change it. */
  const { finish } = useLocalSearchParams<{ finish?: string }>();
  const asked = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [ref, inv] = await Promise.all([api.reference(), api.inventory()]);
      if (!restored.current) {
        restored.current = true;
        const values = (options: Array<{ value: string }>) => options.map(({ value }) => value);
        setSettings(
          await readPreferences(members, {
            mealTypes: values(ref.mealTypes),
            mealTemperatures: values(ref.mealTemperatures),
            equipment: values(ref.equipment),
            foodGroups: values(ref.foodGroups),
          }),
        );
      }
      setReference(ref);
      setInventory(inv);
      setFailure(null);

      // Un aliment épuisé entre deux visites ne doit pas rester sélectionné :
      // le serveur refuserait la génération avec une clé qu'il ne connaît plus.
      const known = new Set(inv.ingredients.map(({ key }) => key));
      if (undefined !== finish && known.has(finish) && asked.current !== finish) {
        asked.current = finish;
        setPriorities([{ key: finish }]);
        return;
      }
      setPriorities((current) => current.filter(({ key }) => known.has(key)));
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, [members, finish]);

  useFocusEffect(
    useCallback(() => {
      void load();
      setFocused(true);

      return () => setFocused(false);
    }, [load]),
  );

  /**
   * Le résultat s'ouvre tout seul si l'on a attendu devant l'écran.
   *
   * C'est la transition qui décide, pas l'état : sans mémoire du statut
   * précédent, revenir ici rouvrirait les résultats à chaque fois, y compris
   * une heure plus tard.
   */
  const previousStatus = useRef(generation.status);

  useEffect(() => {
    const was = previousStatus.current;
    previousStatus.current = generation.status;

    if (focused && 'running' === was && 'ready' === generation.status) {
      haptics.success();
      acknowledgeGeneration();
      router.push('/recipes');
    }
  }, [acknowledgeGeneration, focused, generation.status, router]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if ('running' === generation.status) {
    return <Searching elapsed={elapsed} onCancel={cancelGeneration} top={<TopBar picto="close" onPress={back} />} />;
  }

  if ('error' === generation.status) {
    const { message, request: refused } = generation;

    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" broken />}
        top={<TopBar picto="close" onPress={back} />}
        zone={
          <>
            <BigTitle ground="coral">{"Je n'ai rien trouvé de bon"}</BigTitle>
            <Lead ground="coral">{message}</Lead>
          </>
        }
      >
        <Button label="Réessayer" onPress={() => generate(refused)} />
        <Button label="Changer mes envies" kind="quiet" onPress={acknowledgeGeneration} />
        <Button label="Choisir dans mes recettes" kind="quiet" onPress={() => router.push('/saved')} />
        <Button label="Demander à un autre assistant" kind="quiet" onPress={() => setAskingElsewhere(true)} />
        <OtherAssistant visible={askingElsewhere} onDismiss={() => setAskingElsewhere(false)} request={refused} />
      </Screen>
    );
  }

  if (null === reference || null === inventory) {
    if (null === failure) return <Waiting />;

    return (
      <Breakdown
        ground="yellow"
        title="Impossible de lire vos placards"
        message={failure}
        onBack={back}
        onRetry={() => {
          setFailure(null);
          void load();
        }}
      />
    );
  }

  const request: GenerationRequest = {
    people,
    mealType,
    mealTemperature,
    maxMinutes,
    equipment,
    exclusions: [],
    allowExtraIngredients: allowExtra,
    priorities,
    foodGroups,
  };

  const toFinish = priorities.flatMap((priority) => {
    const ingredient = inventory.ingredients.find(({ key }) => key === priority.key);
    return ingredient ? [priorityText(ingredient, priority)] : [];
  });
  const refused = household?.dietaryExclusions ?? [];
  const without = (values: string[], value: string) =>
    values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

  /** Opened from a food: what one came for is said first. */
  const fromFood = undefined !== finish;
  const wishToFinish = (
    <>
      <SectionTitle>Je veux finir</SectionTitle>
      <FoodRow
        food={toFinish.length > 0 ? artFor(toFinish[0]) : undefined}
        title={toFinish.length > 0 ? toFinish.join(', ') : 'Rien de précis'}
        detail={
          0 === toFinish.length
            ? 'Ce qui presse passe déjà devant'
            : 1 === toFinish.length
              ? "Chaque idée l'utilisera"
              : `Chaque idée utilisera le premier, et si possible ${2 === toFinish.length ? "l'autre" : 'les autres'}`
        }
        onPress={() => setFinishing(true)}
      />
      <Toggle
        label="Il peut manquer un ou deux ingrédients"
        detail="Sinon, seulement ce que vous avez."
        value={allowExtra}
        onChange={(value) => update({ allowExtra: value })}
      />
    </>
  );

  return (
    <View style={styles.page}>
      <Screen
        ground="yellow"
        top={
          <TopBar picto="close" onPress={back}>
            <TextLink
              label="Tout effacer"
              onPress={() => {
                // The equipment belongs to the kitchen, not to tonight's mood.
                update({ ...defaultPreferences(members), equipment });
                setPriorities([]);
              }}
            />
          </TopBar>
        }
        zone={
          <>
            <BigTitle ground="yellow" small>
              {null === mealType || 'dinner' === mealType ? 'Envie de quoi, ce\u00a0soir\u00a0?' : 'Envie de quoi\u00a0?'}
            </BigTitle>
            <Counter value={people} unit="à table" min={1} max={20} onChange={(value) => update({ people: value })} onGround />
          </>
        }
      >
        {'ready' === generation.status ? (
          <>
            <Notice tone="good">Vos plats sont prêts.</Notice>
            <Button
              label="Voir les plats"
              onPress={() => {
                acknowledgeGeneration();
                router.push('/recipes');
              }}
            />
          </>
        ) : null}

        {fromFood ? wishToFinish : null}
        <SectionTitle>Le repas</SectionTitle>
        <Choices
          options={reference.mealTypes}
          selected={null === mealType ? [] : [mealType]}
          onPress={(value) => update({ mealType: mealType === value ? null : value })}
        />

        <SectionTitle>Chaud ou froid</SectionTitle>
        <Choices
          options={reference.mealTemperatures}
          selected={null === mealTemperature ? [] : [mealTemperature]}
          onPress={(value) => update({ mealTemperature: mealTemperature === value ? null : value })}
        />

        <SectionTitle>{"Dans l'assiette, il me faut"}</SectionTitle>
        <Choices
          options={reference.foodGroups.map(({ value, label }) => ({ value, label: GROUP_WORDS[value] ?? label }))}
          selected={foodGroups}
          onPress={(value) => update({ foodGroups: without(foodGroups, value) })}
        />

        <SectionTitle>{"J'ai"}</SectionTitle>
        <Choices
          options={TIMES}
          selected={null === maxMinutes ? [] : [String(maxMinutes)]}
          onPress={(value) => update({ maxMinutes: String(maxMinutes) === value ? null : Number(value) })}
        />

        <SectionTitle>Je peux utiliser</SectionTitle>
        <Choices
          options={reference.equipment}
          selected={equipment}
          onPress={(value) => update({ equipment: without(equipment, value) })}
        />

        {fromFood ? null : wishToFinish}
        <SectionTitle>Ce que vous ne mangez pas</SectionTitle>
        <FoodRow
          title={refused.length > 0 ? refused.map(({ label }) => label).join(', ') : 'Rien de noté'}
          detail={
            refused.some(({ severity }) => 'allergy' === severity)
              ? 'Écartés de chaque idée, dérivés compris. Pour une allergie, un produit inconnu est toujours signalé.'
              : refused.length > 0
                ? 'Écartés de chaque idée, dérivés compris'
                : 'Une allergie, un régime ? Dites-le ici'
          }
          onPress={() => router.push('/profile')}
        />

        <Button
          label="Proposez-moi trois plats"
          hint="Compte environ une minute"
          onPress={() => {
            haptics.tap();
            generate(request);
          }}
          style={styles.submit}
        />
        <TextLink label="Demander à un autre assistant" onPress={() => setAskingElsewhere(true)} />
      </Screen>

      <FinishPicker
        visible={finishing}
        ingredients={inventory.ingredients}
        value={priorities}
        onChange={setPriorities}
        onClose={() => setFinishing(false)}
      />
      <OtherAssistant visible={askingElsewhere} onDismiss={() => setAskingElsewhere(false)} request={request} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  submit: { marginTop: 8 },
});
