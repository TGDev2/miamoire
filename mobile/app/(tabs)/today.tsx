import { useFocusEffect, useRouter, type Href } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { api } from '../../src/api/client';
import { loadFailureText } from '../../src/api/loadFailure';
import type { DinnerResponse, InventorySummary, MealPlanEntry, Recipe } from '../../src/api/types';
import { useFeedback } from '../../src/components/Feedback';
import { Button, RoundButton } from '../../src/design/controls';
import { groundFor, plateFor } from '../../src/design/dishes';
import { Pictogram } from '../../src/design/icons';
import { BigTitle, FoodRow, Lead, Notice, Screen, SectionTitle } from '../../src/design/layout';
import { HeroPlate } from '../../src/design/Plate';
import { Breakdown, Searching, Waiting } from '../../src/design/states';
import { grounds, palette, touch, type, type Ground } from '../../src/design/tokens';
import { useDinner } from '../../src/dinner/DinnerContext';
import {
  datedFoods,
  dishLine,
  inSentence,
  pressing,
  savedBy,
  savesTitle,
  tonight,
  whenText,
  type DatedFood,
} from '../../src/dinner/tonight';
import * as haptics from '../../src/haptics';
import { resyncExpiryAlerts } from '../../src/notifications/useExpiryAlerts';
import { ideasReadyText } from '../../src/recipes/ideas';
import { OtherAssistant } from '../../src/recipes/OtherAssistant';
import { useRecipes } from '../../src/recipes/RecipeContext';
import { useTimers } from '../../src/timers/TimerProvider';
import { TimerRows } from '../../src/timers/TimerRows';
import { useShoppingSession } from '../../src/shopping/ShoppingSessionContext';

const NO_DINNER: DinnerResponse = { state: 'none', id: null, ideas: [], failure: null, cookedName: null };
/** The server gives at most ten foods to check: beyond nine, the count is no longer one. */
const REVIEW_LIMIT = 10;

interface Table {
  inventory: InventorySummary;
  entries: MealPlanEntry[];
  review: number;
  cuts: number;
  /** One of the lesser signals did not answer: silence would read as « nothing to do ». */
  partial: boolean;
}

/**
 * À table: what do we eat tonight. One dish, already found when one arrives, and
 * under it the few things worth a minute.
 */
export default function TodayScreen() {
  const router = useRouter();
  const { notifyFailure } = useFeedback();
  const { dinner: known, searching, elapsed, declined, tried, asked, refresh, prepare, decline } = useDinner();
  /** Three dishes asked for on « Mes envies », kept until the application closes. */
  const { suggestion } = useRecipes();
  /** A return scanned and not yet put away waits on the phone. */
  const pendingReturn = useShoppingSession().lines.length;

  const [table, setTable] = useState<Table | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The server cannot say what is for dinner, while the rest answers. */
  const [mute, setMute] = useState(false);
  const [position, setPosition] = useState(0);
  const [askingElsewhere, setAskingElsewhere] = useState(false);

  // Stock and plans change from other screens, and from other phones: everything
  // is read again each time one comes back here.
  const load = useCallback(async () => {
    void resyncExpiryAlerts();

    try {
      const [inventory, mealPlan, review, cuts, dinnerRead] = await Promise.all([
        api.inventory(),
        api.mealPlan().catch(() => null),
        api.reviewQueue(REVIEW_LIMIT).catch(() => null),
        api.cutQueue().catch(() => null),
        refresh().then(
          () => true,
          () => false,
        ),
      ]);

      setTable({
        inventory,
        entries: mealPlan?.entries ?? [],
        review: review?.items.length ?? 0,
        cuts: cuts?.items.length ?? 0,
        partial: null === mealPlan || null === review || null === cuts,
      });
      setMute(!dinnerRead);
      setFailure(null);
    } catch (exception) {
      setFailure(loadFailureText(exception));
    }
  }, [refresh]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const now = new Date();
  const foods = datedFoods(table?.inventory.ingredients ?? [], now);
  const urgent = pressing(foods);
  const dinner: DinnerResponse =
    null === known || (declined && 'preparing' === known.state)
      ? { ...NO_DINNER, state: mute ? 'failed' : 'none' }
      : known;
  const view = tonight({
    dinner,
    ingredients: table?.inventory.ingredients ?? [],
    entries: table?.entries ?? [],
    searching,
    asked: asked || mute,
    now,
  });

  // The dish is looked for before anyone asks, once a day: the quota of the model
  // is free but small.
  const wanted =
    null !== table && null !== known && !table.partial && 'calm' === view.kind && !view.missed && !declined && !tried && !mute;

  useFocusEffect(
    useCallback(() => {
      if (wanted) void prepare({ alone: true });
    }, [prepare, wanted]),
  );

  if (null === table) {
    if (null === failure) return <Waiting label="Je mets la table" />;

    return (
      <View style={styles.breakdown}>
        <Breakdown
          title="Impossible de préparer votre soirée"
          message={failure}
          onRetry={() => {
            setFailure(null);
            void load();
          }}
        />
      </View>
    );
  }

  async function openFood(key: string) {
    try {
      const { id } = await api.stockItemIdForIngredient(key);
      router.push(`/item/${id}`);
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    }
  }

  if ('searching' === view.kind) return <Searching elapsed={elapsed} onCancel={decline} />;

  const evening = (
    <Pressable
      onPress={() => router.push('/meal-plan')}
      accessibilityRole="button"
      accessibilityLabel={`${weekday(now)} soir`}
      accessibilityHint="Ouvre les prochains repas"
      style={({ pressed }) => [styles.evening, pressed && styles.pressed]}
    >
      <Text style={[type.label, styles.ink]}>{weekday(now)}</Text>
      <View style={styles.soir}>
        <Text style={[type.label, styles.ink]}>soir</Text>
        <Pictogram name="down" size={16} weight={3.4} />
      </View>
    </Pressable>
  );

  const below = (
    <>
      {null !== failure ? <Notice>{failure}</Notice> : null}
      {table.partial ? <Notice tone="quiet">Une partie de cette page n'a pas pu être lue.</Notice> : null}
      <Below
        dishes={suggestion?.recipes.length ?? 0}
        pendingReturn={pendingReturn}
        review={table.review}
        cuts={table.cuts}
        expired={table.inventory.stats.expired}
        go={(href) => router.push(href)}
      />
    </>
  );

  switch (view.kind) {
    case 'ideas': {
      const place = position % dinner.ideas.length;
      const { index, recipe } = dinner.ideas[place];
      const { saved, left } = savedBy(recipe, foods);
      const leftToday = left.filter(({ days }) => days <= 1);

      return (
        <Dish
          ground={groundFor(place)}
          recipe={recipe}
          name={recipe.recipeName}
          line={dishLine(recipe)}
          top={0 === place ? evening : <Text style={[type.label, styles.ink, styles.orElse]}>Ou bien</Text>}
          onOpen={() => router.push(`/dinner/${index}`)}
          onCook={() => router.push(`/dinner/${index}?start=1`)}
          beside={
            <>
              {dinner.ideas.length > 1 ? (
                <RoundButton
                  picto="refresh"
                  label="Proposer un autre plat"
                  onPress={() => {
                    haptics.select();
                    setPosition(place + 1);
                  }}
                />
              ) : null}
              {place > 0 || 1 === dinner.ideas.length ? (
                <RoundButton picto="sliders" label="Choisir mes envies" onPress={() => router.push('/cook')} />
              ) : null}
            </>
          }
        >
          {saved.length > 0 ? (
            <>
              <SectionTitle>{savesTitle(saved.length)}</SectionTitle>
              <Foods foods={saved} onOpen={openFood} />
            </>
          ) : null}
          {leftToday.length > 0 ? (
            <Text style={[type.label, styles.left]}>
              {saved.length > 0 ? 'Mais il laisse' : 'Ce plat laisse'} : {leftToday.map(({ label, days, useBy }) => `${inSentence(label)} (${whenText(days, useBy)})`).join(', ')}.
            </Text>
          ) : null}
          {below}
        </Dish>
      );
    }

    case 'planned': {
      const { entry } = view;
      const { recipe, plan } = entry;
      const route =
        null !== entry.savedRecipeId
          ? `/saved/${entry.savedRecipeId}?mealPlanEntryId=${entry.id}`
          : `/meal-plan-entry/${entry.id}?from=table`;

      return (
        <Dish
          ground="yellow"
          recipe={recipe}
          name={entry.displayName}
          line={recipe && plan ? ('ready' === plan.status ? dishLine({ ...recipe, plan }) : (plan.reason ?? dishLine({ ...recipe, plan }))) : "C'est prévu pour ce soir."}
          top={evening}
          onOpen={recipe ? () => router.push(route as Href) : undefined}
          onCook={recipe ? () => router.push(`${route}&start=1` as Href) : undefined}
        >
          {below}
        </Dish>
      );
    }

    case 'cooked':
      return (
        <Quiet
          title="Le dîner est fait"
          line={view.name ? `${view.name}. Demain, une nouvelle idée.` : 'Demain, une nouvelle idée.'}
          top={evening}
          action="Une autre idée quand même"
          onAction={() => router.push('/cook')}
        >
          {below}
        </Quiet>
      );

    case 'empty':
      return (
        <Screen
          ground="coral"
          hero={<HeroPlate ground="coral" />}
          zone={
            <>
              <BigTitle ground="coral">{"Qu'avez-vous à manger ?"}</BigTitle>
              <Lead ground="coral">{"Remplissez vos placards, je m'occupe du dîner."}</Lead>
            </>
          }
        >
          <Button label="Scanner mes courses" onPress={() => router.push('/scan')} />
          <Button label="Photographier un ticket" kind="quiet" onPress={() => router.push('/receipt')} />
          <Button label="Écrire à la main" kind="quiet" onPress={() => router.push('/add')} />
          {below}
        </Screen>
      );

    case 'failed':
      return (
        <Screen
          ground="coral"
          hero={<HeroPlate ground="coral" broken />}
          top={evening}
          zone={
            <>
              <BigTitle ground="coral">{"Je n'ai rien trouvé de bon"}</BigTitle>
              <Lead ground="coral">
                {view.reason ?? 'Le service de recettes ne répond pas. Vos placards et vos réglages sont intacts.'}
              </Lead>
            </>
          }
        >
          <Button label="Réessayer" onPress={() => void prepare()} />
          <Button label="Choisir dans mes recettes" kind="quiet" onPress={() => router.push('/saved')} />
          <Button label="Demander à un autre assistant" kind="quiet" onPress={() => setAskingElsewhere(true)} />
          <OtherAssistant visible={askingElsewhere} onDismiss={() => setAskingElsewhere(false)} />
          {below}
        </Screen>
      );

    default: {
      const waiting = view.missed || urgent.length > 0;

      return (
        <Quiet
          title={waiting ? "Pas d'idée pour ce soir" : 'Rien ne presse ce soir'}
          line={
            view.missed
              ? "J'ai cherché sans trouver. On réessaie ?"
              : waiting
                ? "Changez d'avis quand vous voulez."
                : 'Faites-vous plaisir, ou sortez dîner.'
          }
          top={evening}
          action={waiting ? 'Chercher une idée' : 'Une idée quand même'}
          onAction={() => void prepare()}
        >
          {foods.length > 0 ? (
            <>
              <SectionTitle>Les prochains à manger</SectionTitle>
              <Foods foods={foods.slice(0, 3)} onOpen={openFood} />
            </>
          ) : null}
          {below}
        </Quiet>
      );
    }
  }
}

function weekday(date: Date): string {
  const name = date.toLocaleDateString('fr-FR', { weekday: 'long' });
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The dish of the evening, prepared or planned. */
function Dish({
  ground,
  recipe,
  name,
  line,
  top,
  onOpen,
  onCook,
  beside,
  children,
}: {
  ground: Ground;
  recipe: Recipe | null;
  name: string;
  line: string;
  top: React.ReactNode;
  onOpen?: () => void;
  onCook?: () => void;
  beside?: React.ReactNode;
  children: React.ReactNode;
}) {
  const plate = null === recipe ? { dish: 'cutlery' as const } : plateFor(recipe);

  return (
    <Screen
      ground={ground}
      hero={<HeroPlate ground={ground} {...plate} />}
      top={top}
      zone={
        <>
          <Pressable
            onPress={onOpen}
            disabled={undefined === onOpen}
            accessibilityHint={onOpen ? 'Ouvre la recette' : undefined}
            style={({ pressed }) => pressed && styles.pressed}
          >
            <BigTitle ground={ground}>{name}</BigTitle>
          </Pressable>
          <Lead ground={ground}>{line}</Lead>
          {onCook ? (
            <View style={styles.actions}>
              <Button
                label="On fait ça"
                onPress={() => {
                  haptics.tap();
                  onCook();
                }}
                style={styles.grow}
              />
              {beside}
            </View>
          ) : null}
        </>
      }
    >
      {children}
    </Screen>
  );
}

/** An evening with nothing to cook: cutlery on blue. */
function Quiet({
  title,
  line,
  top,
  action,
  onAction,
  children,
}: {
  title: string;
  line: string;
  top: React.ReactNode;
  action: string;
  onAction: () => void;
  children: React.ReactNode;
}) {
  return (
    <Screen
      ground="blue"
      hero={<HeroPlate ground="blue" dish="cutlery" />}
      top={top}
      zone={
        <>
          <BigTitle ground="blue">{title}</BigTitle>
          <Lead ground="blue">{line}</Lead>
          <Button label={action} onPress={onAction} style={styles.quietAction} />
        </>
      }
    >
      {children}
    </Screen>
  );
}

/** Foods side by side, three to a line: a name, and when. */
function Foods({ foods, onOpen }: { foods: DatedFood[]; onOpen: (key: string) => void }) {
  return (
    <View style={styles.foods}>
      {foods.map(({ key, label, days, useBy }) => (
        <Pressable
          key={key}
          onPress={() => onOpen(key)}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${whenText(days, useBy)}`}
          accessibilityHint="Ouvre cet aliment"
          style={({ pressed }) => [styles.food, pressed && styles.pressed]}
        >
          <Text style={[type.label, styles.ink]} numberOfLines={2}>
            {label}
          </Text>
          <Text style={[type.small, { color: days <= 1 ? palette.soon : palette.muted }]}>{whenText(days, useBy)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** What is worth a minute, then the other doors of the table. */
function Below({
  dishes,
  pendingReturn,
  review,
  cuts,
  expired,
  go,
}: {
  dishes: number;
  pendingReturn: number;
  review: number;
  cuts: number;
  expired: number;
  go: (href: Href) => void;
}) {
  const ready = ideasReadyText(dishes);
  const { timers } = useTimers();
  const many = (count: number, one: string, several: string) => `${count} ${count > 1 ? several : one}`;

  return (
    <>
      {timers.length > 0 ? (
        <>
          <SectionTitle>Sur le feu</SectionTitle>
          <TimerRows timers={timers} />
        </>
      ) : null}
      {pendingReturn + review + cuts + expired > 0 ? <SectionTitle>Quand vous avez une minute</SectionTitle> : null}
      {pendingReturn > 0 ? (
        <FoodRow
          food="box"
          title="Reprendre le rangement"
          detail={many(pendingReturn, 'produit attend encore', 'produits attendent encore')}
          onPress={() => go('/shopping-review')}
        />
      ) : null}
      {expired > 0 ? (
        <FoodRow
          food="leftovers"
          title="Trier ce qui a dépassé sa date"
          detail={many(expired, 'aliment à regarder', 'aliments à regarder')}
          onPress={() => go('/(tabs)')}
        />
      ) : null}
      {review > 0 ? (
        <FoodRow
          food="can"
          title="Faire le point"
          detail={
            review >= REVIEW_LIMIT
              ? 'Des aliments dont je ne suis plus sûr'
              : many(review, 'aliment dont je ne suis plus sûr', 'aliments dont je ne suis plus sûr')
          }
          onPress={() => go('/review')}
        />
      ) : null}
      {cuts > 0 ? (
        <FoodRow
          food="meat"
          title="Dire sous quelle forme"
          detail={many(cuts, 'aliment : entier, en tranches, en dés ?', 'aliments : entiers, en tranches, en dés ?')}
          onPress={() => go('/cuts')}
        />
      ) : null}

      <SectionTitle>Et aussi</SectionTitle>
      {null !== ready ? <FoodRow title={ready} detail="Trouvés avec vos envies" onPress={() => go('/recipes')} /> : null}
      <FoodRow title="J'ai mangé autre chose" onPress={() => go('/quick-consume')} />
      <FoodRow title="Choisir mes envies" onPress={() => go('/cook')} />
      <FoodRow title="Mes recettes" onPress={() => go('/saved')} />
      <FoodRow title="Les autres soirs" onPress={() => go('/meal-plan')} />
    </>
  );
}

const styles = StyleSheet.create({
  breakdown: { flex: 1, backgroundColor: grounds.coral.base },
  ink: { color: palette.ink },
  pressed: { opacity: 0.6 },

  evening: { minHeight: touch, paddingRight: 8, justifyContent: 'center' },
  soir: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  orElse: { paddingTop: 12 },

  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  grow: { flexGrow: 1, flexShrink: 1 },
  quietAction: { marginTop: 4 },

  foods: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  food: { width: '33.33%', minHeight: touch, paddingRight: 10 },
  left: { color: palette.soon },
});
