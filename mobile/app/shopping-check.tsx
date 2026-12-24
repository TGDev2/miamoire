import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions } from 'react-native';

import { ApiError, api } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import type { CurrentStockSummary, Product } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, RoundButton } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, Lead, Notice, Screen, SectionTitle, TopBar } from '../src/design/layout';
import { HeroPlate } from '../src/design/Plate';
import { Waiting } from '../src/design/states';
import { gutter, palette, touch, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { foodName } from '../src/recipes/foodName';
import { CameraRefused } from '../src/scan/CameraRefused';
import { RETAIL_BARCODE_TYPES, readRetailBarcode } from '../src/scan/retailBarcode';
import { ScanPlate } from '../src/scan/ScanPlate';
import { createScanGate } from '../src/scan/scanGate';
import { byWhen } from '../src/shopping/listText';
import { amountText } from '../src/stock/stockText';

type Answer = { known: false } | { known: true; product: Product; stock: CurrentStockSummary | null };

/**
 * « On en a déjà ? », in front of the shelf. One product, one answer: nothing is
 * added to the cupboards or to the basket.
 */
export default function ShoppingCheckScreen() {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const { notify } = useFeedback();
  const [permission, requestPermission] = useCameraPermissions();
  const [active, setActive] = useState(true);
  const [torch, setTorch] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  /** One product at a time: the camera goes on reading while the server answers. */
  const busy = useRef(false);
  const scanGate = useRef(createScanGate()).current;
  const answered = useRef<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      setActive(true);
      return () => {
        setActive(false);
        setTorch(false);
      };
    }, []),
  );

  async function onScanned(scan: { type: string; data: string }) {
    const data = readRetailBarcode(scan);
    if (null === data || busy.current || !scanGate.counts(data, Date.now())) return;

    busy.current = true;
    answered.current = data;
    haptics.tap();
    setLooking(true);
    setError(null);
    try {
      const { product, currentStock } = await api.lookupBarcode(data);
      setAnswer({ known: true, product, stock: currentStock });
    } catch (exception) {
      if (exception instanceof ApiError && 404 === exception.status) {
        setAnswer({ known: false });
      } else {
        haptics.failure();
        setError(loadFailureText(exception));
      }
    } finally {
      busy.current = false;
      setLooking(false);
    }
  }

  function another() {
    // It is often still in front of the camera: it answers again only once it has left.
    if (null !== answered.current) scanGate.hold(answered.current, Date.now());
    setTorch(false);
    setError(null);
    setAnswer(null);
  }

  async function addToList(product: Product) {
    setAdding(true);
    setError(null);
    try {
      await api.addShoppingListItems([{ label: product.displayName, unit: product.packageUnit ?? 'piece' }]);
      haptics.success();
      notify(`Sur la liste : ${foodName(product.name)}`);
      another();
    } catch (exception) {
      setError(loadFailureText(exception));
    } finally {
      setAdding(false);
    }
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/shopping-list'));

  if (!permission) return <Waiting ground="night" />;
  if (!permission.granted) {
    return (
      <CameraRefused
        permission={permission}
        purpose="La caméra sert à lire le code-barres du produit. Aucune image n'est gardée."
        onAsk={() => void requestPermission()}
        onClose={close}
        instead={{ label: 'Chercher dans mes placards', onPress: () => router.dismissTo(`/(tabs)?search=${Date.now()}`) }}
      />
    );
  }

  if (null !== answer && !answer.known) {
    return (
      <Screen
        ground="lilac"
        hero={<HeroPlate ground="lilac" dish="empty" food="box" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="lilac">{'Je ne le\nconnais pas'}</BigTitle>
            <Lead ground="lilac">{"Ce code-barres n'est pas dans le catalogue. Impossible de dire si vous en avez."}</Lead>
          </>
        }
      >
        <Button label="Vérifier un autre produit" onPress={another} />
        <Button label="Chercher dans mes placards" kind="quiet" onPress={() => router.dismissTo(`/(tabs)?search=${Date.now()}`)} />
      </Screen>
    );
  }

  if (null !== answer) {
    const { product, stock } = answer;
    const name = foodName(product.name);
    const have = null !== stock && stock.quantity > 0;
    const ground = have ? 'yellow' : 'green';

    return (
      <Screen
        ground={ground}
        hero={<HeroPlate ground={ground} dish="empty" food={artFor(name)} />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          have ? (
            <>
              <BigTitle ground={ground}>
                {`Oui, il en reste\u00a0${amountText({ displayQuantity: stock.quantity, displayUnit: stock.unitLabel, quantityIsEstimated: false })}`}
              </BigTitle>
              <Lead ground={ground}>{`${name}.${null === stock.nextUseBy ? '' : ` À manger ${byWhen(stock.nextUseBy, new Date())}.`}`}</Lead>
            </>
          ) : (
            <>
              <BigTitle ground={ground}>{'Non,\nplus du tout'}</BigTitle>
              <Lead ground={ground}>{`${name} : vous pouvez en prendre.`}</Lead>
            </>
          )
        }
      >
        {null !== error ? <Notice>{error}</Notice> : null}
        {have ? null : <Button label="L'ajouter à la liste" onPress={() => void addToList(product)} loading={adding} />}
        <Button label="Vérifier un autre produit" kind={have ? 'main' : 'quiet'} onPress={another} />
        {have ? <Button label="Voir ma liste" kind="quiet" onPress={() => router.dismissTo('/shopping-list')} /> : null}
      </Screen>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Screen
        ground="night"
        top={
          <TopBar picto="close" onPress={close} onNight>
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
        }
        zone={
          <>
            <BigTitle ground="night" small>
              On en a déjà ?
            </BigTitle>
            <ScanPlate size={Math.min(width - 2 * gutter, height * 0.4, 360)}>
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
          </>
        }
      >
        <SectionTitle>{looking ? 'Je regarde dans vos placards' : 'Montrez le code-barres'}</SectionTitle>
        {null !== error ? (
          <Notice>{`${error} Représentez le produit.`}</Notice>
        ) : (
          <Text style={[type.body, styles.ink]}>{"Je vous dis ce qu'il en reste à la maison."}</Text>
        )}
        <Button label="Fermer" kind="quiet" onPress={close} />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({ ink: { color: palette.ink } });
