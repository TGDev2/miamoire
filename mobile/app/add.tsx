import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';

import { ApiError, api, generateOperationKey } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import { keepsOperationKey } from '../src/api/operationKeys';
import type {
  FoodNature,
  FoodProfile,
  Product,
  ProductCutValue,
  ProductTraitValue,
  Reference,
  SpiceLevelValue,
  StorageLocation,
  Unit,
} from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, Choices, Counter, Field, TextLink } from '../src/design/controls';
import { BigTitle, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../src/design/layout';
import { Waiting } from '../src/design/states';
import { palette, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { foodName } from '../src/recipes/foodName';
import { frenchNumber } from '../src/recipes/quantity';
import { recognizeSpice } from '../src/spices/spiceDisplay';
import { parseCount, parseQuantity } from '../src/shopping/triage';
import type { DatedPacks } from '../src/stock/dates';
import { DateBatches, DateChoice } from '../src/stock/DateChoice';
import { SpiceLevels } from '../src/stock/SpiceLevels';
import { capital, placeName } from '../src/stock/stockText';
import { countedAs } from '../src/stock/unitWords';

const NAME_DEBOUNCE_MS = 350;

/** `estimateExpiration` starts false for a pack: its date is printed, an estimate would be less true. */
const onePack = (): DatedPacks => ({ id: 1, numberOfPackages: '1', expirationDate: null, estimateExpiration: false });

const isCounted = (unit: Unit) => 'piece' === unit || 'portion' === unit;

/**
 * One food, written by hand. The name decides the form: the server says what kind
 * of food it is, how one counts it and how long it keeps. A zucchini asks how many;
 * a pack asks how many, and how much in each.
 */
export default function AddScreen() {
  const router = useRouter();
  const { notify } = useFeedback();
  const { barcode } = useLocalSearchParams<{ barcode?: string }>();

  const [reference, setReference] = useState<Reference | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [unknownCode, setUnknownCode] = useState(false);
  const [loading, setLoading] = useState(undefined !== barcode);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<Unit>('g');
  const [spiceLevel, setSpiceLevel] = useState<SpiceLevelValue>('full');
  const [location, setLocation] = useState<StorageLocation>('pantry');
  const [traits, setTraits] = useState<ProductTraitValue[]>([]);
  /** `null`: nothing chosen. The server then reads it off the name rather than emptying it. */
  const [cut, setCut] = useState<ProductCutValue | null>(null);
  const [cutTouched, setCutTouched] = useState(false);
  const [batches, setBatches] = useState<DatedPacks[]>([onePack()]);
  /** Several dates: each then says how many carry it. */
  const [split, setSplit] = useState(false);
  const [note, setNote] = useState('');
  const [detailed, setDetailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** What the server knows of the food: its nature, its natural unit, how long it keeps. */
  const [profile, setProfile] = useState<FoodProfile | null>(null);
  /** Corrected by hand: it always wins over the deduction. */
  const [natureOverride, setNatureOverride] = useState<FoodNature | null>(null);
  /** A unit chosen by hand: the profile no longer replaces it. */
  const unitTouched = useRef(false);
  /** A date chosen by hand: the kind of food no longer replaces it. */
  const dateTouched = useRef(false);
  /** Kept until it works: a double tap, or a lost answer, must not create the food twice. */
  const operationKey = useRef<string | null>(null);

  useEffect(() => {
    let left = false;

    api
      .reference()
      .then((found) => left || setReference(found))
      .catch((exception) => left || setError(loadFailureText(exception)));

    if (undefined !== barcode) {
      api
        .lookupBarcode(barcode)
        .then(({ product: found }) => {
          if (left) return;
          setProduct(found);
          setName(found.name);
          setBrand(found.brand ?? '');
          setTraits(found.traits);
          // A code describes a pack: what it holds is known, and wins over the natural unit.
          if (found.packageQuantity) setQuantity(String(found.packageQuantity));
          if (found.packageUnit) {
            setUnit(found.packageUnit);
            unitTouched.current = true;
          }
        })
        .catch((exception) => {
          if (left) return;
          if (exception instanceof ApiError && 404 === exception.status) setUnknownCode(true);
          else setError(loadFailureText(exception));
        })
        .finally(() => left || setLoading(false));
    }

    return () => {
      left = true;
    };
  }, [barcode]);

  const typed = (product?.name ?? name).trim();

  useEffect(() => {
    if (typed.length < 3) {
      setProfile(null);
      return undefined;
    }

    let left = false;
    const timer = setTimeout(async () => {
      try {
        const found = await api.foodProfile({
          name: typed,
          category: product?.category,
          storageLocation: location,
          traits,
          scanned: Boolean(product?.barcode),
        });
        if (left) return;

        setProfile(found);
        // « Escalopes de poulet » already names its shape, and this household may have said
        // its own before. A choice made by hand holds, unless it no longer fits the food.
        const suggested = found.suggestedCut ?? found.detectedCut;
        setCut((current) => {
          if (!cutTouched) return suggested;
          return null !== current && found.plausibleCuts.includes(current) ? current : suggested;
        });
      } catch {
        // Without a profile the form is the one of a pack: it still works.
        if (!left) setProfile(null);
      }
    }, NAME_DEBOUNCE_MS);

    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [typed, product?.category, product?.barcode, location, traits, cutTouched]);

  const nature: FoodNature = natureOverride ?? profile?.nature ?? 'packaged';
  const fresh = 'fresh' === nature;

  useEffect(() => {
    if (fresh && !unitTouched.current && profile?.naturalUnit) setUnit(profile.naturalUnit);
  }, [fresh, profile?.naturalUnit]);

  // Nothing is printed on a fresh food: its date is estimated at once, and shown. Never over
  // a date chosen by hand.
  useEffect(() => {
    if (!dateTouched.current) {
      setBatches((current) => current.map((batch) => ({ ...batch, expirationDate: null, estimateExpiration: fresh })));
    }
  }, [fresh]);

  useEffect(() => {
    if (!detailed) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setDetailed(false);
      return true;
    });
    return () => back.remove();
  }, [detailed]);

  /** Counted one by one: each pack is a piece, there is nothing else to say. */
  const counted = fresh && isCounted(unit);
  const spice = null !== recognizeSpice(typed, reference?.spices);
  const cuts = (reference?.productCuts ?? []).filter(({ value }) => (profile?.plausibleCuts ?? []).includes(value));
  const unitLabel = reference?.units.find(({ value }) => value === unit)?.label ?? unit;
  const estimate = profile?.shelfLife.until ?? null;
  /** Fresh and weighed: there is no pack to count. */
  const weighed = fresh && !counted && !split;
  const count = weighed ? 1 : batches.reduce((total, batch) => total + parseCount(batch.numberOfPackages), 0);
  const each = counted ? 1 : parseQuantity(quantity);
  const things = `${counted ? ('portion' === unit ? 'portion' : 'pièce') : 'paquet'}${count > 1 ? 's' : ''}`;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  function chooseUnit(next: Unit) {
    unitTouched.current = true;
    setUnit(next);
    if (isCounted(next)) setQuantity('');
  }

  /** Forgets the food, keeps the place: a bag is usually emptied into the same cupboard. */
  function next() {
    setName('');
    setBrand('');
    setQuantity('');
    setSpiceLevel('full');
    setTraits([]);
    setCut(null);
    setCutTouched(false);
    setNote('');
    setBatches([onePack()]);
    setSplit(false);
    setProfile(null);
    setNatureOverride(null);
    setProduct(null);
    setUnknownCode(false);
    unitTouched.current = false;
    dateTouched.current = false;
  }

  async function save(another: boolean) {
    setError(null);
    if ('' === typed) {
      setError("Dites-moi d'abord ce que c'est.");
      return;
    }
    if (!spice && null === each) {
      setError(fresh ? 'Dites-moi combien il y en a.' : "Dites-moi ce qu'il y a dans un paquet.");
      return;
    }

    setBusy(true);
    operationKey.current ??= generateOperationKey();

    try {
      await api.createStockItem(
        {
          productId: product?.id,
          barcode: product ? undefined : barcode,
          name: product ? undefined : typed,
          brand: product ? undefined : brand.trim() || undefined,
          numberOfPackages: 1,
          // A jar goes with its level, no weight: the server chooses the size of the jar.
          quantityPerPackage: spice ? undefined : (each ?? undefined),
          unit: spice ? undefined : unit,
          spiceLevel: spice ? spiceLevel : undefined,
          storageLocation: location,
          // Left out, each of these is read off the name by the server, which remembers
          // that it was its own deduction.
          traits: traits.length > 0 ? traits : undefined,
          nature: natureOverride ?? undefined,
          cut: cut ?? undefined,
          note: note.trim() || undefined,
          batches: batches.map(({ numberOfPackages, expirationDate, estimateExpiration }) => ({
            numberOfPackages: spice || weighed ? 1 : parseCount(numberOfPackages),
            expirationDate: estimateExpiration ? null : expirationDate,
            estimateExpiration,
          })),
        },
        operationKey.current,
      );
      operationKey.current = null;

      haptics.success();
      notify(`Rangé : ${foodName(typed)}`);
      if (another) next();
      else close();
    } catch (exception) {
      // The server may have written: the same key then serves the next try.
      if (!keepsOperationKey(exception)) operationKey.current = null;
      setError(loadFailureText(exception));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Waiting ground="yellow" label="Je cherche ce produit" />;

  if (detailed) {
    return (
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
        <Screen
          key="details"
          ground="yellow"
          top={<TopBar onPress={() => setDetailed(false)} />}
          zone={
            <BigTitle ground="yellow" small>
              {'' === typed ? 'Plus de détails' : `${foodName(typed)}, en détail`}
            </BigTitle>
          }
        >
          {product ? null : <Field label="Marque" value={brand} onChangeText={setBrand} placeholder="Facultatif" />}
          <SectionTitle>{"C'est"}</SectionTitle>
          <Choices
            options={[
              { value: 'fresh', label: 'Un produit frais' },
              { value: 'packaged', label: 'Un produit emballé' },
            ]}
            selected={[nature]}
            onPress={(value) => setNatureOverride(value as FoodNature)}
          />
          <SectionTitle>Il est</SectionTitle>
          <Choices
            options={reference?.productTraits ?? []}
            selected={traits}
            onPress={(value) => setTraits((current) => (current.includes(value) ? current.filter((trait) => trait !== value) : [...current, value]))}
          />
          <Field label="Une note" value={note} onChangeText={setNote} placeholder="Reste du repas de dimanche" />
          <Button label="C'est bon" onPress={() => setDetailed(false)} />
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  const chosenTraits = (reference?.productTraits ?? []).filter(({ value }) => traits.includes(value)).map(({ label }) => label.toLowerCase());
  const details = [brand.trim(), ...chosenTraits, note.trim()].filter(Boolean).join(', ');

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground="yellow"
        top={<TopBar picto="close" onPress={close} />}
        zone={
          product ? (
            <>
              <BigTitle ground="yellow" small>
                {foodName(product.name)}
              </BigTitle>
              {product.brand ? <Lead ground="yellow">{product.brand}</Lead> : null}
            </>
          ) : (
            <>
              <BigTitle ground="yellow" small>
                {"Qu'est-ce\nque c'est ?"}
              </BigTitle>
              <Field label="Son nom" value={name} onChangeText={setName} placeholder="Courgettes, riz, reste de gratin…" autoFocus onGround />
              {unknownCode ? <Lead ground="yellow">Ce code-barres, je ne le connais pas encore.</Lead> : null}
            </>
          )
        }
      >
        {spice ? (
          <>
            <SectionTitle>Une épice ! Où en est le pot ?</SectionTitle>
            <SpiceLevels value={spiceLevel} onChange={setSpiceLevel} />
            <Text style={[type.small, styles.muted]}>Pas besoin de la peser.</Text>
          </>
        ) : (
          <>
            <SectionTitle>Combien ?</SectionTitle>
            {split || weighed ? null : (
              <Counter
                value={count}
                unit={things}
                onChange={(value) => setBatches((current) => [{ ...current[0], numberOfPackages: String(value) }])}
              />
            )}
            {counted ? null : (
              <Field
                label={fresh ? `En ${unitLabel}` : `Dans chaque paquet, en ${unitLabel}`}
                value={quantity}
                onChangeText={setQuantity}
                keyboardType="decimal-pad"
              />
            )}
            <Choices options={(reference?.units ?? []).map(countedAs)} selected={[unit]} onPress={(value) => chooseUnit(value as Unit)} />
            {null !== each && !counted && count > 1 ? (
              <Text style={[type.body, styles.ink]}>{`${frenchNumber(Math.round(each * count * 100) / 100)} ${unitLabel} en tout.`}</Text>
            ) : null}
          </>
        )}

        <SectionTitle>Rangé où ?</SectionTitle>
        <Choices
          options={(['pantry', 'fridge', 'freezer'] as const).map((value) => ({ value, label: capital(placeName(value)) }))}
          selected={[location]}
          onPress={setLocation}
        />

        {/* Asked only when the answer changes a recipe: a chicken breast has four shapes, flour has none. */}
        {cuts.length > 0 ? (
          <>
            <SectionTitle>Sous quelle forme ?</SectionTitle>
            <Choices
              options={cuts}
              selected={null === cut ? [] : [cut]}
              onPress={(value) => {
                setCutTouched(true);
                setCut(value === cut ? null : value);
              }}
            />
          </>
        ) : null}

        {spice ? null : (
          <>
            <SectionTitle>À manger avant</SectionTitle>
            {split ? (
              <DateBatches
                batches={batches}
                unit="avec cette date"
                estimate={estimate}
                onChange={(value) => {
                  dateTouched.current = true;
                  setBatches(value);
                }}
                onMerge={() => {
                  setSplit(false);
                  setBatches((current) => [{ ...current[0], numberOfPackages: String(count) }]);
                }}
              />
            ) : (
              <>
                <DateChoice
                  value={batches[0]}
                  estimate={estimate}
                  explanation={profile?.shelfLife.explanation}
                  onChange={(answer) => {
                    dateTouched.current = true;
                    setBatches((current) => [{ ...current[0], ...answer }]);
                  }}
                />
                {count > 1 ? <TextLink label="Ils n'ont pas tous la même date" onPress={() => setSplit(true)} style={styles.start} /> : null}
              </>
            )}
          </>
        )}

        <FoodRow title="Plus de détails" detail={'' === details ? 'Marque, état, note' : details} onPress={() => setDetailed(true)} />

        {/* Next to the button that said no: the top of the page may be far away. */}
        {null !== error ? <Notice>{error}</Notice> : null}
        <Button label="Ranger" onPress={() => void save(false)} loading={busy} />
        <Button label="Ranger et en écrire un autre" kind="quiet" onPress={() => void save(true)} disabled={busy} />
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  start: { alignSelf: 'flex-start' },
});
