import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, ApiError } from '../api/client';
import { loadFailureText } from '../api/loadFailure';
import type { ConfirmationResponse, InventoryIngredient } from '../api/types';
import { useFeedback } from '../components/Feedback';
import { newSession, type CookingSession } from '../cooking/cookingSessions';
import { Button, TextLink } from '../design/controls';
import { plateFor } from '../design/dishes';
import { artFor } from '../design/foods';
import { BigTitle, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../design/layout';
import { FoodDot, HeroPlate } from '../design/Plate';
import { corner, face, palette, touch, type } from '../design/tokens';
import { useDinner } from '../dinner/DinnerContext';
import { datedFoods, pressing, wasDinner } from '../dinner/tonight';
import * as haptics from '../haptics';
import { confirmationLineText } from '../spices/spiceDisplay';
import { foodName } from './foodName';
import { amountsOf, parseQuantity, shortagesIn, usedLines, type Shortage } from './usedFoods';
import { quantityText } from './quantity';

/**
 * « À table ! » What was really used, then the cupboards are up to date. The model
 * said 250 g of cream and one took 180: writing down the recipe would make the
 * stock lie at every meal, and it is the stock that decides the next one.
 */
export function MealEnd({
  session,
  onChange,
  onSteps,
  onAgain,
  onClose,
}: {
  session: CookingSession;
  onChange: (session: CookingSession) => void;
  /** Back to the steps; `null` when the recipe has none. */
  onSteps: (() => void) | null;
  onAgain: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { refresh } = useDinner();
  const { notify, notifyFailure } = useFeedback();

  const { recipe, meal } = session;
  const proposal = recipe.stockConsumptionProposal;
  const ground = meal?.ground ?? 'coral';

  const [amounts, setAmounts] = useState(() => amountsOf(proposal));
  const [stock, setStock] = useState<InventoryIngredient[]>([]);
  const [result, setResult] = useState<ConfirmationResponse | null>(null);
  const [shortages, setShortages] = useState<Shortage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keeping, setKeeping] = useState(false);
  /** One key for this end of meal, even for a session that has none. */
  const operationKey = useRef(meal?.operationKey ?? `${session.id}-${session.createdAt.toString(36)}`);

  // The dates, to say what this meal saved. Read before anything leaves the cupboards.
  useEffect(() => {
    let left = false;
    if (undefined !== session.eatenAt) return undefined;
    api
      .inventory()
      .then(({ ingredients }) => left || setStock(ingredients))
      .catch(() => undefined);
    return () => {
      left = true;
    };
  }, []);

  const saved = useMemo(() => {
    const used = new Set((result?.lines ?? []).filter(({ applied }) => applied > 0).map(({ key }) => key));
    return pressing(datedFoods(stock, new Date())).filter(({ key }) => used.has(key));
  }, [result, stock]);

  function leave() {
    void refresh().catch(() => undefined);
    router.dismissTo('/today');
  }

  async function takeOut() {
    const invalid = proposal.find(({ key }) => null === parseQuantity(amounts[key]));
    if (undefined !== invalid) {
      setError(`Je n'arrive pas à lire la quantité de ${foodName(invalid.label)}.`);
      return;
    }
    const lines = usedLines(proposal, amounts);
    if (0 === lines.length) {
      leave();
      return;
    }

    haptics.tap();
    setError(null);
    setBusy(true);
    try {
      const { savedRecipeId, mealPlanEntryId } = session.source;
      const confirmed = await api.confirmRecipe(
        operationKey.current,
        recipe.recipeName,
        lines,
        undefined !== savedRecipeId ? { savedId: savedRecipeId } : { recipe },
        mealPlanEntryId,
        wasDinner(meal?.dinner ?? false, new Date()),
      );
      setResult(confirmed);
      onChange({ ...session, eatenAt: Date.now() });
      haptics.success();
      void refresh().catch(() => undefined);
    } catch (exception) {
      const missing = exception instanceof ApiError && 409 === exception.status ? shortagesIn(exception.details) : [];
      if (missing.length > 0) setShortages(missing);
      else setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  async function keep() {
    setKeeping(true);
    try {
      const { id } = await api.saveRecipe(recipe);
      onChange({ ...session, source: { ...session.source, savedRecipeId: id } });
      notify('Gardée dans vos recettes');
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setKeeping(false);
    }
  }

  if (undefined !== session.eatenAt) {
    return (
      <Screen
        ground="green"
        hero={<HeroPlate ground="green" />}
        top={<TopBar picto="close" onPress={leave} />}
        zone={
          <>
            <BigTitle ground="green">Bon appétit !</BigTitle>
            <Lead ground="green">
              {null === result || result.replayed
                ? 'Ce repas a déjà été retiré de vos placards. Je ne le compte pas deux fois.'
                : 'Vos placards sont à jour.'}
            </Lead>
          </>
        }
      >
        {saved.length > 0 ? (
          <>
            <SectionTitle>{1 === saved.length ? 'Un aliment sauvé' : `${saved.length} aliments sauvés`}</SectionTitle>
            {saved.map(({ key, label }) => (
              <FoodRow key={`saved-${key}`} food={artFor(label)} title={foodName(label)} />
            ))}
          </>
        ) : null}
        {null !== result && !result.replayed ? (
          <>
            <SectionTitle>Retiré de vos placards</SectionTitle>
            {result.lines.map((line, position) => (
              <Text key={`line-${position}`} style={[type.body, styles.ink]}>
                {undefined !== line.spiceLevelAfter
                  ? confirmationLineText(line)
                  : `${foodName(line.label)} : ${quantityText(line.applied, line.unit) || line.applied}`}
              </Text>
            ))}
            {result.lines.some(({ quantityWasEstimated }) => quantityWasEstimated) ? (
              <Notice tone="quiet">{"Une des quantités était estimée, pas mesurée. Vérifiez ce qu'il reste."}</Notice>
            ) : null}
          </>
        ) : null}
        <View style={styles.push} />
        {undefined === session.source.savedRecipeId ? (
          <Button label="Garder cette recette" picto="heart" kind="quiet" onPress={() => void keep()} loading={keeping} />
        ) : null}
        <Button label="Fini" onPress={leave} />
        <TextLink
          label="Refaire ce plat"
          onPress={() => {
            const now = Date.now();
            onChange({
              ...newSession(recipe, session.source, now),
              id: session.id,
              meal: { operationKey: `again-${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`, dinner: false, ground, blocked: meal?.blocked ?? false },
            });
            onAgain();
          }}
        />
      </Screen>
    );
  }

  if (null !== shortages) {
    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" {...plateFor(recipe)} />}
        top={<TopBar picto="close" onPress={onClose} />}
        zone={
          <>
            <BigTitle ground="coral">{"Quelqu'un s'est servi avant vous"}</BigTitle>
            <Lead ground="coral">{"Vos placards ont changé entre-temps. Je n'ai rien retiré pour ne pas me tromper."}</Lead>
          </>
        }
      >
        {shortages.map(({ label, available, unit }) => (
          <FoodRow
            key={label}
            food={artFor(label)}
            title={foodName(label)}
            trailing={available > 0 ? `il reste ${quantityText(available, unit)}` : "il n'en reste plus"}
            pressing
          />
        ))}
        <View style={styles.push} />
        <Button label="Revoir les quantités" onPress={() => setShortages(null)} />
        <Button label="Ne rien retirer" kind="quiet" onPress={leave} />
      </Screen>
    );
  }

  const nothing = 0 === proposal.length || true === meal?.blocked;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground={ground}
        hero={<HeroPlate ground={ground} {...plateFor(recipe)} />}
        top={<TopBar picto="close" onPress={onClose} />}
        zone={
          <>
            <BigTitle ground={ground}>À table !</BigTitle>
            <Lead ground={ground}>
              {nothing
                ? 'Je ne sais pas quoi retirer de vos placards pour cette recette. Faites-le depuis Placards.'
                : "Qu'avez-vous vraiment utilisé ? Je mets vos placards à jour."}
            </Lead>
          </>
        }
      >
        {null !== error ? <Notice>{error}</Notice> : null}
        {nothing
          ? null
          : proposal.map(({ key, label, quantity, unit }) => {
              const name = foodName(label);
              const changed = parseQuantity(amounts[key]) !== quantity;

              return (
                <View key={key} style={styles.row}>
                  <FoodDot food={artFor(label)} />
                  <View style={styles.name}>
                    <Text style={[type.row, styles.ink]}>{name}</Text>
                    {changed ? <Text style={[type.small, styles.muted]}>prévu : {quantityText(quantity, unit)}</Text> : null}
                  </View>
                  <TextInput
                    value={amounts[key] ?? ''}
                    onChangeText={(value) => setAmounts((all) => ({ ...all, [key]: value }))}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    accessibilityLabel={`Quantité utilisée, ${name}`}
                    style={styles.amount}
                  />
                  <Text style={[type.label, styles.muted, styles.unit]}>{'piece' === unit ? '' : unit}</Text>
                </View>
              );
            })}
        <View style={styles.push} />
        {nothing ? (
          <Button label="Fini" onPress={leave} />
        ) : (
          <>
            <Button label="Retirer de mes placards" onPress={() => void takeOut()} loading={busy} />
            <Button label="Ne rien retirer" kind="quiet" onPress={leave} disabled={busy} />
          </>
        )}
        {null !== onSteps ? <TextLink label="Revenir aux étapes" onPress={onSteps} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  push: { flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1 },
  amount: {
    width: 84,
    minHeight: touch + 4,
    borderRadius: corner.field,
    backgroundColor: palette.mist,
    color: palette.ink,
    fontFamily: face.extraBold,
    fontSize: 20,
    textAlign: 'center',
  },
  unit: { width: 32 },
});
