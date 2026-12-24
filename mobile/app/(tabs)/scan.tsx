import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError, api } from '../../src/api/client';
import { Button, Pair, RoundButton } from '../../src/design/controls';
import type { FoodArt } from '../../src/design/art';
import { artFor } from '../../src/design/foods';
import { Notice, TopBar } from '../../src/design/layout';
import { Waiting } from '../../src/design/states';
import { corner, grounds, gutter, palette, space, touch, type } from '../../src/design/tokens';
import { typeset } from '../../src/design/typeset';
import * as haptics from '../../src/haptics';
import { foodName } from '../../src/recipes/foodName';
import { CameraRefused } from '../../src/scan/CameraRefused';
import { RETAIL_BARCODE_TYPES, readRetailBarcode } from '../../src/scan/retailBarcode';
import { ScanPlate } from '../../src/scan/ScanPlate';
import { createScanGate } from '../../src/scan/scanGate';
import { useShoppingSession } from '../../src/shopping/ShoppingSessionContext';

/**
 * One looks at the products, not at the screen: a failure stays much longer than
 * a confirmation, or the product would be missing without anything having said so.
 */
const FOUND_MS = 1500;
const FAILED_MS = 5000;

interface Said {
  title: string;
  detail?: string;
  food: FoodArt;
}

/** The last code read, to undo it without leaving the camera. */
interface LastScan {
  barcode: string;
  /** `null`: a code nobody knows, to be named at the end. */
  name: string | null;
}

/** « + »: every product shown to the plate goes to the basket; it is put away at the end. */
export default function ScanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const [active, setActive] = useState(true);
  const [said, setSaid] = useState<Said | null>(null);
  const [torch, setTorch] = useState(false);
  const [lastScan, setLastScan] = useState<LastScan | null>(null);
  const { lines, addScannedLine, undoScan } = useShoppingSession();

  /** A product counts once per time it is shown to the camera: see `scanGate`. */
  const scanGate = useRef(createScanGate());
  const pendingLookups = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useFocusEffect(
    useCallback(() => {
      setActive(true);

      return () => {
        setActive(false);
        setTorch(false);
      };
    }, []),
  );

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function say(next: Said, failed = false) {
    setSaid(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(null), failed ? FAILED_MS : FOUND_MS);
  }

  async function onScanned(scan: { type: string; data: string }) {
    // A reading that is no valid food code scanned nothing: it adds no line and
    // does not hold back the next one.
    const data = readRetailBarcode(scan);
    if (null === data || !scanGate.current.counts(data, Date.now())) return;

    const existing = lines.find((line) => line.barcode === data);
    if (existing) {
      addScannedLine(data, { product: null, householdVariant: null });
      haptics.tap();
      const name = '' === existing.name.trim() ? null : foodName(existing.name);
      say({ title: name ?? 'Encore celui-là', detail: `${existing.numberOfPackages + 1} dans le panier`, food: null === name ? 'box' : artFor(name) });
      setLastScan({ barcode: data, name });
      return;
    }

    if (pendingLookups.current.has(data)) return;
    pendingLookups.current.add(data);

    try {
      const { product, householdVariant, shoppingListItem } = await api.lookupBarcode(data);
      addScannedLine(data, { product, householdVariant, shoppingListItem });

      const name = foodName(householdVariant?.name ?? product.name);
      haptics.success();
      setLastScan({ barcode: data, name });
      say({ title: name, detail: shoppingListItem ? 'Il était sur votre liste' : undefined, food: artFor(name) });
    } catch (error) {
      if (error instanceof ApiError && 404 === error.status) {
        // A valid code the catalogue does not know: kept, to be named at the end.
        addScannedLine(data, { product: null, householdVariant: null });
        haptics.tap();
        setLastScan({ barcode: data, name: null });
        say({ title: 'Celui-là, je ne le connais pas', food: 'box' });
      } else if (!(error instanceof ApiError && 401 === error.status)) {
        // Nobody answered: what this product is remains unknown. An empty line would
        // make one type what the catalogue probably knows; showing it again finds it.
        // (The session already takes care of a 401.)
        haptics.failure();
        say({ title: 'Pas de réseau, repassez-le', detail: 'Il manque encore au panier', food: 'box' }, true);
      }
    } finally {
      pendingLookups.current.delete(data);
    }
  }

  function undoLastScan() {
    if (null === lastScan) return;

    haptics.removed();
    undoScan(lastScan.barcode);
    // Without this, showing it again at once to correct oneself would do nothing.
    scanGate.current.forget(lastScan.barcode);
    say({ title: 'Retiré du panier', detail: lastScan.name ?? undefined, food: null === lastScan.name ? 'box' : artFor(lastScan.name) });
    setLastScan(null);
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (!permission) return <Waiting ground="night" />;
  if (!permission.granted) {
    return (
      <CameraRefused
        permission={permission}
        purpose="La caméra sert à lire les codes-barres. Aucune image n'est gardée."
        onAsk={() => void requestPermission()}
        onClose={close}
        instead={{ label: 'Écrire à la main', onPress: () => router.push('/add') }}
      />
    );
  }

  const count = lines.reduce((total, line) => total + line.numberOfPackages, 0);
  const title = said?.title ?? (0 === count ? 'Montrez-moi\nle code-barres' : 'Montrez-moi\nle suivant');
  const plate = Math.min(width - 2 * gutter, height * 0.4, 360);

  return (
    <View style={styles.page}>
      {active ? <StatusBar style="light" /> : null}
      <View style={[styles.zone, { paddingTop: insets.top + space.md }]}>
        <TopBar picto="close" onPress={close} onNight>
          {/* Codes are often read in a cupboard or the boot of a car. */}
          <RoundButton
            picto="torch"
            label={torch ? 'Éteindre la lampe' : 'Allumer la lampe'}
            size={touch}
            fill={torch ? palette.white : palette.nightFill}
            color={torch ? palette.ink : palette.white}
            onPress={() => {
              haptics.select();
              setTorch((on) => !on);
            }}
          />
        </TopBar>
        {/* Always the same height: the plate must not move under the product. */}
        <View style={styles.words} accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={[type.step, styles.onNight]}>
            {typeset(title)}
          </Text>
          {said?.detail ? (
            <Text numberOfLines={1} style={[type.body, styles.onNight]}>
              {said.detail}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.stage}>
        <ScanPlate size={plate} food={said?.food}>
          {active ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: [...RETAIL_BARCODE_TYPES] }}
              onBarcodeScanned={(event) => void onScanned(event)}
            />
          ) : null}
        </ScanPlate>
      </View>

      <View style={styles.sheet}>
        <ScrollView bounces={false} contentContainerStyle={[styles.actions, { paddingBottom: insets.bottom + space.lg }]}>
          <View style={styles.basket}>
            <View style={styles.flex}>
              <Text style={[type.row, styles.ink]}>
                {0 === count ? 'Le panier est vide' : `${count} ${count > 1 ? 'produits' : 'produit'} dans le panier`}
              </Text>
              {lastScan?.name ? (
                <Text numberOfLines={1} style={[type.small, styles.muted]}>
                  {`Dernier : ${lastScan.name}`}
                </Text>
              ) : null}
            </View>
            <Button label="Fini" kind="go" onPress={() => router.push('/shopping-review')} disabled={0 === lines.length} style={styles.done} />
          </View>
          {null !== lastScan && null === lastScan.name ? (
            <Notice tone="quiet">{"Je le garde dans le panier. Vous me direz ce que c'est à la fin."}</Notice>
          ) : null}
          {null !== lastScan ? <Button label="Retirer le dernier" kind="quiet" picto="undo" onPress={undoLastScan} /> : null}
          <Pair>
            <Button label="Le ticket" kind="quiet" hint="Photographier le ticket de caisse pour remplir le panier" onPress={() => router.push('/receipt')} />
            <Button label="À la main" kind="quiet" onPress={() => router.push('/add')} />
          </Pair>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  onNight: { color: palette.white },
  page: { flex: 1, backgroundColor: grounds.night.base },
  zone: { paddingHorizontal: gutter, gap: space.sm },
  words: { minHeight: 104, gap: 2 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sheet: {
    flexShrink: 1,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },
  actions: { paddingTop: 20, paddingHorizontal: gutter, gap: 10 },
  basket: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60 },
  done: { minHeight: touch, borderRadius: touch / 2, paddingHorizontal: 22 },
});
