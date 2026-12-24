import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { ApiError, api } from '../src/api/client';
import type { ReceiptDuplicate, ReceiptReading } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, TextLink } from '../src/design/controls';
import { BigTitle, Dialog, Lead, Screen, TopBar } from '../src/design/layout';
import { HeroPlate, Plate } from '../src/design/Plate';
import { Waiting } from '../src/design/states';
import { corner, grounds, gutter, palette, space, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { CameraRefused } from '../src/scan/CameraRefused';
import { useShoppingSession } from '../src/shopping/ShoppingSessionContext';

/** A long receipt does not fit one frame: up to three photos, read as one. */
const MAX_PHOTOS = 3;

/**
 * Text, not a barcode: the model must read every character of a thermal
 * print. Six tenths keeps a phone photo sharp and well under the server's
 * 8 MB without resizing it — the one thing that would blur the small print.
 */
const PHOTO_QUALITY = 0.6;

/** Said when the reading service itself is out: the two other ways in still work. */
const DEGRADED_HINT = 'Le scanner et la liste de courses marchent toujours.';

interface Photo {
  uri: string;
  width: number;
  height: number;
  /** The JPEG bytes, base64: what the server reads. */
  base64: string;
}

/**
 * The receipt, read at once: one photo instead of one scan per product. Its
 * lines land in the basket already resolved, and the return shows what came in.
 */
export default function ReceiptScreen() {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const { notify } = useFeedback();
  const { addReceiptReading } = useShoppingSession();
  const [permission, requestPermission] = useCameraPermissions();

  /** The camera is mounted only while the screen is in front, like the scanner. */
  const [active, setActive] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  /** The camera is up: before the first photo, and after « Autre photo ». */
  const [framing, setFraming] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The same receipt was read these last weeks: same shop, date and total.
   * Nothing is added before the person says so.
   */
  const [twice, setTwice] = useState<{ reading: ReceiptReading; duplicate: ReceiptDuplicate } | null>(null);

  const camera = useRef<CameraView>(null);
  /** The reading in flight: « Annuler » and leaving the screen abort it. */
  const controller = useRef<AbortController | null>(null);
  /** False once the screen is gone: a read that ends then has no state left to update. */
  const mounted = useRef(true);

  useFocusEffect(
    useCallback(() => {
      setActive(true);

      return () => {
        setActive(false);
        setCameraReady(false);
      };
    }, []),
  );

  // Leaving the screen aborts the read in flight, and nothing of it may land
  // afterwards. The app going to the background is not leaving: the request
  // goes on, and its answer is there when the person comes back.
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);

  const count = photos.length;
  const showCamera = active && !reading && count < MAX_PHOTOS && (framing || 0 === count);

  function openCamera() {
    setCameraReady(false);
    setFraming(true);
  }

  async function capture() {
    const view = camera.current;
    if (!view || capturing) return;

    setCapturing(true);
    setError(null);
    try {
      // Base64 from the camera itself: the app's `fetch` cannot attach a file
      // to a form, so the photo travels inside a JSON body.
      const picture = await view.takePictureAsync({ quality: PHOTO_QUALITY, skipProcessing: false, base64: true });
      if (!picture.base64) throw new Error('No image data');
      haptics.tap();
      setPhotos((current) => [
        ...current,
        { uri: picture.uri, width: picture.width, height: picture.height, base64: picture.base64 as string },
      ]);
      setCameraReady(false);
      setFraming(false);
    } catch {
      haptics.failure();
      notify("La photo n'a pas pu être prise. Réessayez.");
    } finally {
      setCapturing(false);
    }
  }

  function removePhoto(index: number) {
    haptics.removed();
    setCameraReady(false);
    setPhotos((current) => current.filter((unused, position) => position !== index));
  }

  /** After an unreadable answer: the last photo goes, the camera comes back for a better one. */
  function retakeLast() {
    setError(null);
    setPhotos((current) => current.slice(0, -1));
    openCamera();
  }

  async function read() {
    if (0 === count || reading) return;

    const own = new AbortController();
    controller.current = own;
    setReading(true);
    setError(null);
    haptics.tap();

    try {
      const reading = await api.readReceipt(
        photos.map((photo) => ({ mediaType: 'image/jpeg', data: photo.base64 })),
        { signal: own.signal },
      );
      if (own.signal.aborted) return;

      if (0 === reading.lines.length && 0 === reading.ignored.length) {
        haptics.failure();
        setError('Reprenez la photo de plus près, le ticket bien à plat et bien éclairé.');
        return;
      }

      if (null !== reading.duplicateOf) {
        setTwice({ reading, duplicate: reading.duplicateOf });
        return;
      }

      accept(reading);
    } catch (exception) {
      // A cancellation is a gesture, not a failure: nothing to say.
      if (exception instanceof ApiError && exception.isAborted) return;

      haptics.failure();
      setError(failureMessage(exception));
    } finally {
      if (controller.current === own) controller.current = null;
      // Gone meanwhile: the cleanup aborted the read, the screen is not there to update.
      if (mounted.current) setReading(false);
    }
  }

  /** The lines join the basket and the triage opens: the normal end of a read. */
  function accept(reading: ReceiptReading) {
    const added = addReceiptReading(reading);
    haptics.success();
    notify(1 === added.length ? 'Ticket lu : un produit' : `Ticket lu : ${added.length} produits`);
    router.replace('/shopping-review');
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if (!permission) return <Waiting ground="night" />;
  if (!permission.granted) {
    return (
      <CameraRefused
        permission={permission}
        purpose="La caméra sert à photographier le ticket. La photo est lue, puis oubliée."
        onAsk={() => void requestPermission()}
        onClose={close}
        instead={{ label: 'Écrire à la main', onPress: () => router.replace('/add') }}
      />
    );
  }

  if (reading) {
    return (
      <>
        <StatusBar style="light" />
        <Screen
          ground="night"
          zone={
            <>
              <Plate ground="night" size={300} dish="ticket" style={styles.centered} />
              <BigTitle ground="night">Je lis votre ticket</BigTitle>
              <Lead ground="night">Ligne par ligne, quarante secondes au plus.</Lead>
            </>
          }
        >
          <Button label="Annuler" kind="quiet" onPress={() => controller.current?.abort()} />
        </Screen>
      </>
    );
  }

  if (null !== error) {
    return (
      <>
        <StatusBar style="light" />
        <Screen
          ground="night"
          hero={<HeroPlate ground="night" broken />}
          top={<TopBar picto="close" onPress={close} onNight />}
          zone={
            <>
              <BigTitle ground="night">{"Je n'arrive pas à le lire"}</BigTitle>
              <Lead ground="night">{error}</Lead>
            </>
          }
        >
          <Button label="Reprendre la photo" hint="Remplace la dernière photo" onPress={retakeLast} />
          <Button label={count > 1 ? 'Réessayer avec celles-ci' : 'Réessayer avec celle-ci'} kind="quiet" onPress={() => void read()} />
          <Button label="Scanner les produits" kind="quiet" onPress={() => router.replace('/scan')} />
        </Screen>
      </>
    );
  }

  if (showCamera) {
    // Portrait, like a receipt: more lines per photo than a landscape frame.
    const frame = Math.min(width - 2 * gutter, height * 0.5 * 0.75);

    return (
      <>
        <StatusBar style="light" />
        <Screen
          ground="night"
          top={<TopBar picto={count > 0 ? 'back' : 'close'} onPress={count > 0 ? () => setFraming(false) : close} onNight />}
          zone={
            <>
              <BigTitle ground="night" small>
                {count > 0 ? 'La suite du ticket' : 'Le ticket,\nbien à plat'}
              </BigTitle>
              <View style={[styles.frame, { width: frame, height: frame / 0.75 }]}>
                <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" onCameraReady={() => setCameraReady(true)} />
                <Corners width={frame} height={frame / 0.75} />
              </View>
            </>
          }
        >
          <View style={styles.shutterRow}>
            <Text style={[type.label, styles.side]}>{`Photo ${count + 1} sur ${MAX_PHOTOS}`}</Text>
            <Pressable
              onPress={() => void capture()}
              disabled={!cameraReady || capturing}
              accessibilityRole="button"
              accessibilityLabel="Prendre la photo"
              accessibilityState={{ disabled: !cameraReady || capturing, busy: capturing }}
              style={({ pressed }) => [styles.shutter, (pressed || capturing) && styles.shutterPressed, !cameraReady && styles.waiting]}
            >
              <View style={styles.shutterRing} />
            </Pressable>
            <View style={styles.side} />
          </View>
        </Screen>
      </>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Screen
        ground="night"
        top={<TopBar picto="close" onPress={close} onNight />}
        zone={
          <>
            <BigTitle ground="night" small>
              {'Tout le ticket\ny est ?'}
            </BigTitle>
            <View style={styles.photos}>
              {photos.map((photo, index) => (
                <View key={photo.uri} style={styles.photo}>
                  <Image source={{ uri: photo.uri }} style={styles.image} resizeMode="cover" accessibilityLabel={`Photo ${index + 1} du ticket`} />
                  <TextLink label="Retirer" color={palette.white} onPress={() => removePhoto(index)} />
                </View>
              ))}
            </View>
          </>
        }
      >
        <Text style={[type.body, styles.ink]}>{"Jusqu'à trois photos pour un long ticket. Elles sont lues, puis oubliées."}</Text>
        <Button label="Lire le ticket" onPress={() => void read()} />
        {count < MAX_PHOTOS ? <Button label="Ajouter une photo" kind="quiet" picto="camera" onPress={openCamera} /> : null}

        <Dialog visible={null !== twice} title="Ce ticket, je l'ai déjà lu" onDismiss={() => setTwice(null)}>
          <Text style={[type.body, styles.ink]}>
            {null === twice ? '' : `C'était ${readAt(twice.duplicate)}. L'ajouter encore compterait tout deux fois.`}
          </Text>
          <Button
            label="Ne pas l'ajouter"
            onPress={() => {
              haptics.removed();
              setTwice(null);
            }}
          />
          <Button
            label="L'ajouter quand même"
            kind="quiet"
            onPress={() => {
              if (null === twice) return;
              setTwice(null);
              accept(twice.reading);
            }}
          />
        </Dialog>
      </Screen>
    </>
  );
}

/** Round corners drawn over the camera: Android does not clip it. */
function Corners({ width, height }: { width: number; height: number }) {
  const r = corner.card;
  const hole = `M${r} 0H${width - r}A${r} ${r} 0 0 1 ${width} ${r}V${height - r}A${r} ${r} 0 0 1 ${width - r} ${height}H${r}A${r} ${r} 0 0 1 0 ${height - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <SvgXml
        xml={`<svg viewBox="0 0 ${width} ${height}"><path fill-rule="evenodd" d="M0 0H${width}V${height}H0Z${hole}" fill="${grounds.night.base}"/></svg>`}
        width={width}
        height={height}
      />
    </View>
  );
}

/**
 * Why a read failed. A `503` is the reading service itself (the provider down,
 * the quota spent) and no answer at all is the network: in both cases the
 * scanner and the list still work, and the screen says so.
 */
function failureMessage(exception: unknown): string {
  const message = exception instanceof Error ? exception.message : 'Je ne sais pas pourquoi.';
  const serviceDown = exception instanceof ApiError && (503 === exception.status || 0 === exception.status);

  return serviceDown ? `${message} ${DEGRADED_HINT}` : message;
}

/** « lundi 21 octobre, 14 produits »: the earlier read, in the phone's time. */
function readAt({ readAt: at, lineCount }: ReceiptDuplicate): string {
  const day = new Date(at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  return `le ${day}, ${lineCount} ${lineCount > 1 ? 'produits' : 'produit'}`;
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  centered: { alignSelf: 'center' },
  frame: { alignSelf: 'center', backgroundColor: '#000000' },

  shutterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  side: { flex: 1, color: palette.ink },
  shutter: { width: 84, height: 84, borderRadius: 42, padding: 6, backgroundColor: grounds.coral.base },
  shutterPressed: { backgroundColor: grounds.coral.shade },
  waiting: { opacity: 0.4 },
  shutterRing: { flex: 1, borderRadius: 36, borderWidth: 4, borderColor: palette.white },

  photos: { flexDirection: 'row', gap: space.md },
  photo: { flex: 1, maxWidth: '50%', padding: space.sm, borderRadius: corner.card, backgroundColor: '#2A534C' },
  image: { width: '100%', aspectRatio: 3 / 4, borderRadius: corner.field },
});
