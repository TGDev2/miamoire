import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, generateOperationKey } from '../api/client';
import { loadFailureText } from '../api/loadFailure';
import type {
  ConfirmationResponse,
  ConsumptionLine,
  InventoryIngredient,
  MealSlot,
  ProductCutValue,
  Recipe,
  RecipePlan,
  Reference,
} from '../api/types';
import { useFeedback } from '../components/Feedback';
import { cookingSourceFor } from '../cooking/cookingProgress';
import { openSession } from '../cooking/cookingSessions';
import { Button, Choices, Pair, TextLink } from '../design/controls';
import { DayChoices } from '../design/DayChoices';
import { plateFor } from '../design/dishes';
import { artFor } from '../design/foods';
import { BigTitle, Dialog, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../design/layout';
import { HeroPlate } from '../design/Plate';
import { corner, face, palette, touch, type, type Ground } from '../design/tokens';
import { datedFoods, inSentence, wasDinner, whenText } from '../dinner/tonight';
import * as haptics from '../haptics';
import { confirmationLineText, spiceSection } from '../spices/spiceDisplay';
import { mealSlotOptions } from '../theme';
import { AllTimers } from '../timers/TimerRows';
import type { CookRoute } from './CookMode';
import { foodName } from './foodName';
import { frenchNumber, quantityText } from './quantity';
import { readSteps, stepText } from './recipeSteps';
import { utensilsText } from './utensils';

/**
 * L'écran d'une recette, qu'elle vienne d'une génération ou des enregistrées.
 *
 * Il était écrit dans `app/recipe/[index].tsx` et n'y servait qu'aux
 * propositions du moment. Le dupliquer pour les recettes conservées aurait
 * dédoublé la déduction de stock — la partie qu'il vaut le mieux n'avoir écrite
 * qu'une fois.
 */
export function RecipeDetailView({
  recipe,
  plan,
  operationKey,
  savedId,
  onSavedChange,
  mealPlanEntryId,
  ground = 'coral',
  dinner = false,
  start = false,
}: {
  recipe: Recipe;
  /**
   * L'état actuel, recalculé — pour une recette fraîche, celui attaché par la
   * génération ; pour une recette enregistrée, celui tout juste refetché par
   * l'écran appelant. Jamais celui figé dans le JSON enregistré : c'est la
   * seule source de vérité pour le badge et pour bloquer la confirmation.
   */
  plan: RecipePlan;
  /** Rend la confirmation rejouable : la même clé ne déduit qu'une fois. */
  operationKey: string;
  /** Identifiant de l'enregistrement, `null` si la recette n'est pas conservée. */
  savedId: string | null;
  onSavedChange: (id: string | null) => void;
  /** Le repas planifié dont cette confirmation tient lieu — sa réservation est remplacée par cette consommation. */
  mealPlanEntryId?: string;
  ground?: Ground;
  /** Opened from « À table »: making it settles the evening for the household. */
  dinner?: boolean;
  /** « On fait ça » was already said on the previous screen: go straight to the stove. */
  start?: boolean;
}) {
  const router = useRouter();
  const { notify, notifyFailure } = useFeedback();

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingOut, setSendingOut] = useState(false);
  // Session seulement : un double ajout est sans risque (le serveur
  // dédoublonne par variante), donc rien n'oblige à retenir cet état au-delà
  // de cet écran.
  const [addedToList, setAddedToList] = useState(false);
  const [addingToList, setAddingToList] = useState(false);

  /** The reader was told the allergy cannot be ruled out, and chose to look anyway. */
  const [riskRead, setRiskRead] = useState(false);
  const [planningOpen, setPlanningOpen] = useState(false);
  const [planDate, setPlanDate] = useState<string | null>(null);
  const [planSlot, setPlanSlot] = useState<MealSlot | null>(null);
  const [addingToPlan, setAddingToPlan] = useState(false);
  const [addedToPlan, setAddedToPlan] = useState(false);

  /**
   * Le mode cuisine est une route : la session (recette, étapes cochées) est
   * enregistrée sur le téléphone, et la même recette venue du même endroit
   * rouvre la même session. L'endroit se lit une fois, à l'ouverture de la fiche :
   * enregistrer une proposition en cours de route ne change pas la session.
   */
  const steps = useMemo(() => readSteps(recipe).steps, [recipe]);
  const spiceLines = useMemo(() => spiceSection(recipe, plan), [recipe, plan]);
  const cookingOrigin = useRef({ savedId, mealPlanEntryId });
  const [openingCook, setOpeningCook] = useState(false);

  /**
   * L'apprentissage par la recette.
   *
   * Quand l'inventaire ignore la forme d'un aliment, le modèle DÉCLARE celle
   * qu'il a supposée (`assumedCut`). On l'affiche à l'endroit exact où elle se
   * démentit — la fiche recette, là où le défaut « escalope au lieu de tranches »
   * a été vu — et un appui l'enregistre sur la variante, pour toujours.
   */
  const [reference, setReference] = useState<Reference | null>(null);
  /** The cupboards, for the deadlines only: without them the rows simply say less. */
  const [stock, setStock] = useState<InventoryIngredient[]>([]);
  const [correcting, setCorrecting] = useState<{
    key: string;
    label: string;
    itemId: string;
    options: Array<{ value: ProductCutValue; label: string }>;
  } | null>(null);
  const [picked, setPicked] = useState<ProductCutValue | null>(null);
  const [correctionBusy, setCorrectionBusy] = useState(false);
  /** Clé d'inventaire → libellé retenu, pour dire ce qui vient d'être appris. */
  const [learned, setLearned] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;

    // Les libellés des découpes viennent du serveur, jamais du client. Un échec
    // n'a aucune conséquence : la ligne « supposé » ne s'affiche simplement pas.
    api
      .reference()
      .then((found) => {
        if (!cancelled) setReference(found);
      })
      .catch(() => undefined);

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

  // Recalculée à chaque rendu, elle se reconstruisait à chaque caractère tapé
  // dans un champ de quantité — pour un référentiel qui, lui, ne bouge pas.
  const cutLabels = useMemo(
    () => new Map((reference?.productCuts ?? []).map((option) => [option.value, option.label])),
    [reference],
  );

  /** Ouvre le choix : les découpes plausibles pour CET aliment, telles que le serveur les connaît. */
  async function openCorrection(key: string, label: string) {
    setCorrectionBusy(true);
    try {
      const { id } = await api.stockItemIdForIngredient(key);
      const item = await api.stockItem(id);

      setPicked(null);
      setCorrecting({
        key,
        label,
        itemId: id,
        options: (reference?.productCuts ?? []).filter(
          (option) =>
            item.variant.plausibleCuts.includes(option.value) || item.variant.cut === option.value,
        ),
      });
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setCorrectionBusy(false);
    }
  }

  async function applyCorrection(value: ProductCutValue, label: string) {
    if (null === correcting) return;

    setCorrectionBusy(true);
    try {
      await api.updateStockItem(correcting.itemId, { cut: value }, generateOperationKey());
      setLearned((current) => ({ ...current, [correcting.key]: label }));
      setCorrecting(null);
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setCorrectionBusy(false);
    }
  }

  // Ces trois états ne se lisent jamais comme sûrs : mieux vaut ne pas confirmer
  // que de laisser croire qu'une composition inconnue ou un aliment introuvable
  // ne change rien.
  const blocked = ['incompatible', 'safety_unknown', 'needs_reassociation'].includes(plan.status);

  /** Tout ou rien : pas de sélection ligne par ligne, un retrait se fait depuis l'écran liste. */
  async function addMissingToList() {
    setError(null);
    setAddingToList(true);
    try {
      await api.addShoppingListItems(
        recipe.missingIngredients.map((ingredient) => ({
          label: foodName(ingredient.label),
          quantity: ingredient.quantity,
          unit: ingredient.unit,
        })),
      );
      setAddedToList(true);
      notify('Ajouté à votre liste de courses');
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setAddingToList(false);
    }
  }

  /** Une réservation souple, jamais une déduction : rien n'est retiré du stock avant une vraie préparation. */
  async function addToMealPlan() {
    if (null === planDate || null === planSlot) {
      return;
    }

    setError(null);
    setAddingToPlan(true);
    try {
      await api.addMealPlanEntry(
        savedId !== null
          ? { date: planDate, mealSlot: planSlot, savedRecipeId: savedId }
          : { date: planDate, mealSlot: planSlot, recipe },
      );
      setAddedToPlan(true);
      setPlanningOpen(false);
      notify('Ce repas est prévu');
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setAddingToPlan(false);
    }
  }

  /**
   * Sends this recipe, with the stock, to another assistant to be changed.
   * The changed version comes back as a new recipe through "Importer une
   * recette"; this one stays as it is. Closing the share sheet is not an error.
   */
  async function sendOutForChanges() {
    haptics.tap();
    setError(null);
    setSendingOut(true);
    try {
      const { prompt } = await api.modificationPrompt(
        savedId !== null ? { savedRecipeId: savedId } : { recipe },
      );
      await Share.share({ message: prompt });
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setSendingOut(false);
    }
  }

  /** Crée la session de cuisine de cette recette, ou reprend celle qui existe, puis y va. */
  async function openStove(place = '') {
    haptics.tap();
    setOpeningCook(true);
    setError(null);
    try {
      const session = await openSession(recipe, cookingSourceFor(cookingOrigin.current), Date.now(), {
        operationKey,
        dinner,
        ground,
        blocked,
      });
      const route: CookRoute = `/cooking/${encodeURIComponent(session.id)}${place}`;
      router.push(route);
    } catch {
      setError("Impossible d'ouvrir le mode cuisine : la session n'a pas pu être enregistrée sur le téléphone.");
    } finally {
      setOpeningCook(false);
    }
  }

  async function toggleSaved() {
    setError(null);
    setSaving(true);
    try {
      if (savedId === null) {
        const saved = await api.saveRecipe(recipe);
        onSavedChange(saved.id);
        notify('Gardée dans vos recettes');
      } else {
        await api.deleteSavedRecipe(savedId);
        onSavedChange(null);
        notify('Retirée de vos recettes');
      }
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    } finally {
      setSaving(false);
    }
  }

  /** Ouvre la fiche du lot le plus urgent de cet aliment — le stock a pu changer depuis la génération. */
  async function openIngredient(key: string) {
    try {
      const { id } = await api.stockItemIdForIngredient(key);
      router.push(`/item/${id}`);
    } catch (exception) {
      notifyFailure(loadFailureText(exception));
    }
  }

  const forbidden = 'incompatible' === plan.status;
  const risky = 'safety_unknown' === plan.status;

  // A danger is read before the stove is lit, whoever said « On fait ça ».
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current || forbidden || risky || 0 === steps.length) return;
    started.current = true;
    void openStove();
  });

  const dates = useMemo(() => new Map(datedFoods(stock, new Date()).map((food) => [food.key, food])), [stock]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/today'));
  const hero = <HeroPlate ground={ground} {...plateFor(recipe)} />;
  const top = <TopBar onPress={back} />;

  if (forbidden) {
    return (
      <Screen ground={ground} hero={hero} top={top} zone={<BigTitle ground={ground}>{recipe.recipeName}</BigTitle>}>
        <Notice>{plan.reason ?? 'Cette recette contient un aliment que votre foyer ne mange plus.'}</Notice>
        <Text style={[type.body, styles.ink]}>Je ne la proposerai pas, et je ne toucherai pas à vos placards.</Text>
        <View style={styles.push} />
        <Button label="Trouver un autre plat" onPress={() => router.push('/cook')} />
        {savedId !== null ? (
          <Button label="La retirer de mes recettes" kind="loss" onPress={() => void toggleSaved()} loading={saving} />
        ) : null}
      </Screen>
    );
  }

  if (risky && !riskRead) {
    return (
      <Screen ground={ground} hero={hero} top={top} zone={<BigTitle ground={ground}>{recipe.recipeName}</BigTitle>}>
        <Notice>{plan.reason ?? "Je ne peux pas vous garantir l'absence de ce qui vous est interdit."}</Notice>
        <Text style={[type.body, styles.ink]}>
          {"C'est une allergie stricte. Lisez les étiquettes avant de cuisiner, ou choisissez un autre plat."}
        </Text>
        {plan.lines
          .filter((line) => 'safety_unknown' === line.status)
          .map((line) => (
            <FoodRow
              key={line.key}
              food={artFor(line.label)}
              title={foodName(line.label)}
              trailing="à vérifier"
              pressing
              onPress={() => void openIngredient(line.key)}
            />
          ))}
        <View style={styles.push} />
        <Button label="Choisir un autre plat" onPress={back} />
        <Button label="Voir quand même la recette" kind="quiet" onPress={() => setRiskRead(true)} />
      </Screen>
    );
  }

  const serves = `pour ${recipe.servings} ${recipe.servings > 1 ? 'personnes' : 'personne'}`;
  const tools = utensilsText(recipe.utensils);
  const cook = steps.length > 0 ? (
    <Button
      label="On fait ça"
      loading={openingCook}
      onPress={() => void openStove()}
      hint="Passer en mode cuisine : une étape à la fois, écran allumé"
    />
  ) : null;

  return (
    // Les champs de quantité sont en bas de page, et le clavier les couvrait :
    // on corrigeait « 250 » en « 180 » sans voir ce qu'on tapait.
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground={ground}
        hero={hero}
        top={top}
        zone={
          <>
            <BigTitle ground={ground}>{recipe.recipeName}</BigTitle>
            <Lead ground={ground}>
              {`${recipe.preparationTime} minutes, ${serves}.${tools ? ` ${tools}.` : ''}`}
            </Lead>
          </>
        }
      >
        {/* Les minuteurs qui tournent restent à portée de vue, d'une recette à l'autre. */}
        <AllTimers />
        {null !== error ? <Notice>{error}</Notice> : null}
        {blocked ? <Notice>{plan.reason ?? 'Vérifiez les aliments de cette recette avant de cuisiner.'}</Notice> : null}

        {cook}
        <Pair>
          <Button
            label={savedId === null ? 'Garder' : 'Gardée'}
            kind="quiet"
            picto={savedId === null ? 'heart' : 'check'}
            onPress={() => void toggleSaved()}
            loading={saving}
            hint={savedId === null ? 'Tout le foyer la retrouve dans « Mes recettes »' : 'La retire de « Mes recettes »'}
          />
          {undefined === mealPlanEntryId ? (
            <Button
              label={addedToPlan ? 'Prévu' : 'Prévoir'}
              kind="quiet"
              picto={addedToPlan ? 'check' : undefined}
              disabled={addedToPlan}
              onPress={() => setPlanningOpen(true)}
            />
          ) : null}
        </Pair>

        {recipe.summary ? <Text style={[type.body, styles.ink]}>{recipe.summary}</Text> : null}

        {recipe.ingredientsFromInventory.length > 0 ? <SectionTitle>Dans vos placards</SectionTitle> : null}
        {recipe.ingredientsFromInventory.map((ingredient, position) => {
          const { key, label, quantity, unit, essential, assumedCut } = ingredient;
          const dated = undefined === key ? undefined : dates.get(key);
          const assumed = undefined !== assumedCut && 'none' !== assumedCut ? cutLabels.get(assumedCut) : undefined;
          const known = undefined === key ? undefined : learned[key];
          const canCorrect = undefined !== key && undefined === known && undefined !== assumed;
          const said = [
            dated && dated.days < 7 ? whenText(dated.days, dated.useBy) : null,
            essential ? null : 'facultatif',
            known ? `${inSentence(known)}, c'est noté` : assumed ? `${inSentence(assumed)}, je suppose` : null,
          ]
            .filter(Boolean)
            .join(', ');
          const detail = `${said.charAt(0).toUpperCase()}${said.slice(1)}${said && canCorrect ? '.' : ''}`;

          return (
            <FoodRow
              key={`inv-${position}`}
              food={artFor(label)}
              title={label}
              detail={detail || undefined}
              // La supposition du modèle, montrée là où elle se dément. Une fois
              // corrigée, la variante s'en souvient et toutes les recettes
              // suivantes la connaîtront.
              action={canCorrect ? 'Corriger' : undefined}
              trailing={quantityText(quantity, unit)}
              onPress={
                undefined === key
                  ? undefined
                  : canCorrect
                    ? () => {
                        if (!correctionBusy) void openCorrection(key, label);
                      }
                    : () => void openIngredient(key)
              }
            />
          );
        })}

        {spiceLines.length > 0 ? (
          <View testID="spiceSection" style={styles.group}>
            <SectionTitle>Les épices</SectionTitle>
            {spiceLines.map((line, position) => (
              <View key={`spice-${position}`}>
                <FoodRow
                  food="spice"
                  title={line.label}
                  detail={[line.dose, line.moment, line.technique, line.warning].filter(Boolean).join('. ')}
                />
                {line.substitute !== null ? <Text style={[type.small, styles.muted]}>{line.substitute}</Text> : null}
                {line.pairsWith.length > 0 ? (
                  <Text style={[type.small, styles.muted]}>Va bien avec : {line.pairsWith.join(', ')}</Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {recipe.missingIngredients.length > 0 ? (
          <>
            <SectionTitle>Il vous manque</SectionTitle>
            {recipe.missingIngredients.map((ingredient, position) => (
              <FoodRow
                key={`missing-${position}`}
                food={artFor(ingredient.label)}
                title={foodName(ingredient.label)}
                detail={ingredient.essential ? undefined : 'facultatif'}
                trailing={quantityText(ingredient.quantity, ingredient.unit)}
              />
            ))}
            <Button
              label={addedToList ? 'Sur votre liste' : 'Mettre sur la liste'}
              kind="quiet"
              picto={addedToList ? 'check' : undefined}
              onPress={() => void addMissingToList()}
              loading={addingToList}
              disabled={addedToList}
            />
          </>
        ) : null}

        {recipe.substitutions.length > 0 ? (
          <>
            <SectionTitle>{"J'ai adapté"}</SectionTitle>
            {recipe.substitutions.map(({ original, replacedBy, reason }, position) => (
              <Text key={`sub-${position}`} style={[type.body, styles.ink]}>
                {replacedBy} au lieu de {inSentence(original)}. {reason}
              </Text>
            ))}
          </>
        ) : null}

        <SectionTitle>Comment on fait</SectionTitle>
        {steps.map((step, position) => (
          <View key={`step-${position}`} style={styles.step} accessible accessibilityLabel={`Étape ${position + 1}. ${step.text}`}>
            <View style={styles.stepNumber}>
              <Text style={[type.label, styles.stepNumberText]}>{position + 1}</Text>
            </View>
            <Text style={[type.body, styles.ink, styles.stepText]}>{stepText(step.text)}</Text>
          </View>
        ))}
        {cook}
        <TextLink label={sendingOut ? 'Envoi…' : 'Faire modifier par un autre assistant'} onPress={() => void (sendingOut || sendOutForChanges())} />

        {!blocked && recipe.stockConsumptionProposal.length > 0 ? (
          <TextLink label="C'est déjà mangé" onPress={() => void (openingCook || openStove('?end=1'))} />
        ) : null}
      </Screen>

      <Dialog visible={planningOpen} title="Prévoir ce plat" onDismiss={() => setPlanningOpen(false)}>
        <Text style={[type.label, styles.ink]}>Quel jour ?</Text>
        <DayChoices value={planDate} onChange={setPlanDate} />
        <Text style={[type.label, styles.ink]}>À quel moment ?</Text>
        <Choices options={mealSlotOptions} selected={null === planSlot ? [] : [planSlot]} onPress={setPlanSlot} />
        <Button
          label="Prévoir ce repas"
          onPress={() => void addToMealPlan()}
          loading={addingToPlan}
          disabled={null === planDate || null === planSlot}
        />
      </Dialog>

      <Dialog
        visible={null !== correcting}
        title={`${foodName(correcting?.label ?? '')} : sous quelle forme ?`}
        onDismiss={() => setCorrecting(null)}
      >
        <Lead ground="white">{"La cuisson en dépend. Je m'en souviendrai la prochaine fois."}</Lead>
        <Choices options={correcting?.options ?? []} selected={null === picked ? [] : [picked]} onPress={setPicked} />
        <Button
          label="Enregistrer"
          disabled={null === picked}
          loading={correctionBusy}
          onPress={() => {
            const option = correcting?.options.find(({ value }) => value === picked);
            if (option) void applyCorrection(option.value, option.label);
          }}
        />
      </Dialog>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  push: { flexGrow: 1 },
  group: { gap: 14 },

  step: { flexDirection: 'row', gap: 14 },
  stepNumber: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.ink,
  },
  stepNumberText: { color: palette.white },
  stepText: { flex: 1, paddingTop: 4 },

});
