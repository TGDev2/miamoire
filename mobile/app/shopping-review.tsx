import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';

import { ApiError, api } from '../src/api/client';
import { loadFailureText } from '../src/api/loadFailure';
import type { ReceiptIgnoredLine, Reference, ShoppingListItem } from '../src/api/types';
import { useFeedback } from '../src/components/Feedback';
import { Button, TextLink } from '../src/design/controls';
import { artFor } from '../src/design/foods';
import { BigTitle, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../src/design/layout';
import { FoodDot, HeroPlate } from '../src/design/Plate';
import { palette, touch as target, type } from '../src/design/tokens';
import * as haptics from '../src/haptics';
import { basketTitle, lineAmount, lineDetail, lineName, products } from '../src/shopping/basketText';
import { LineDetails } from '../src/shopping/LineDetails';
import { QuestionCard, type LinePatch } from '../src/shopping/QuestionCard';
import { useShoppingSession } from '../src/shopping/ShoppingSessionContext';
import { confirmPayloadFor, groupLines, mergeResolved, resolvePayloadFor, touch } from '../src/shopping/triage';
import type { LineGroup } from '../src/shopping/triage';
import { placeName } from '../src/stock/stockText';

/** A name is typed letter by letter: the server is asked once the typing pauses. */
const NAME_DEBOUNCE_MS = 400;

/**
 * Leaving one field for the next is a blur, then a focus: the line is released
 * only once no field of it took the focus back meanwhile.
 */
const HOLD_RELEASE_MS = 80;

/** Enough to recognise the basket. The rest unfolds. */
const READY_SHOWN = 6;

/**
 * The end of the shopping. The basket goes to the server once, which fills every
 * empty field — habits, catalogue, estimated date, place, shape — and asks at most
 * one question per line. The page shows the questions, then one button that puts
 * everything else away. The lines left to answer are not sent: they stay here.
 */
export default function ShoppingReviewScreen() {
  const router = useRouter();
  const { commitWithUndo } = useFeedback();
  const {
    lines,
    updateLine,
    removeLine,
    addListLines,
    ignoredReceiptLines,
    restoreIgnoredLine,
    ignoreLine,
    returnOperationKey,
    completeReturn,
  } = useShoppingSession();

  const [reference, setReference] = useState<Reference | null>(null);
  /** The lines whose resolution is in flight. */
  const [resolving, setResolving] = useState<string[]>([]);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  /** The per-line messages of a refused confirmation, by line id. */
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  /** The line opened in full, over the basket. */
  const [detailed, setDetailed] = useState<string | null>(null);
  /** The lines of a confirmation held by the undo toast: hidden, not yet written. */
  const [sending, setSending] = useState<string[]>([]);
  /** How many were just put away: the page then says so, and what is left to answer. */
  const [done, setDone] = useState<number | null>(null);
  /** The ready lines past the first few unfold. */
  const [allReady, setAllReady] = useState(false);
  /** The ticked lines of the shopping list, offered when the basket is empty. */
  const [checkedListItems, setCheckedListItems] = useState<ShoppingListItem[]>([]);
  /**
   * The lines a field of which has focus, by the group they are shown in.
   * A line that becomes ready at the first digit of its quantity would jump
   * to the other group, where its editor is remounted and the next digits
   * are lost (lesson 43): it moves once the field is left.
   */
  const [held, setHeld] = useState<Partial<Record<string, LineGroup>>>({});

  // The basket is read through a ref when an answer arrives, never from the
  // render that sent the request: a chip tapped meanwhile must win (lesson 9).
  const linesRef = useRef(lines);
  linesRef.current = lines;
  /** Per line, the number of the latest resolve request: an older answer is dropped. */
  const requestSequence = useRef(new Map<string, number>());
  /** The lines already sent to resolve at least once since the screen opened. */
  const seen = useRef(new Set<string>());
  /** The lines whose last resolution failed: « Réessayer » sends these. */
  const failed = useRef(new Set<string>());
  const nameTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** Per line, the pending release of its hold, after a blur. */
  const releaseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    api.reference().then(setReference).catch(() => {});

    return () => {
      for (const timer of nameTimers.current.values()) clearTimeout(timer);
      for (const timer of releaseTimers.current.values()) clearTimeout(timer);
    };
  }, []);

  const resolveLines = useCallback(
    async (ids: string[]) => {
      const targets = linesRef.current.filter((line) => ids.includes(line.id));
      if (0 === targets.length) return;

      const sequences = new Map<string, number>();
      for (const line of targets) {
        const sequence = (requestSequence.current.get(line.id) ?? 0) + 1;
        requestSequence.current.set(line.id, sequence);
        sequences.set(line.id, sequence);
      }
      const targetIds = targets.map((line) => line.id);
      const isLatest = (id: string) => requestSequence.current.get(id) === sequences.get(id);

      setResolving((current) => Array.from(new Set([...current, ...targetIds])));

      try {
        const response = await api.resolveGroceryReturn(targets.map(resolvePayloadFor));

        for (const resolved of response.lines) {
          // A newer request for this line is in flight: its answer wins.
          if (!isLatest(resolved.lineKey)) continue;

          failed.current.delete(resolved.lineKey);
          updateLine(resolved.lineKey, (line) => mergeResolved(line, resolved));
        }
        setResolveError(null);
      } catch (exception) {
        for (const id of targetIds) {
          if (isLatest(id)) failed.current.add(id);
        }
        // The lines stay as they are, and the screen says it could not know —
        // never that there is nothing to ask (lesson 27).
        setResolveError(loadFailureText(exception));
      } finally {
        setResolving((current) => current.filter((id) => !(targetIds.includes(id) && isLatest(id))));
      }
    },
    [updateLine],
  );

  // Every line the screen has not sent yet goes to the server: the basket on
  // opening, a line added from the list, a scan while this screen is open.
  useEffect(() => {
    const fresh = lines.filter((line) => !seen.current.has(line.id)).map((line) => line.id);
    if (0 === fresh.length) return;

    for (const id of fresh) seen.current.add(id);
    void resolveLines(fresh);
  }, [lines, resolveLines]);

  const empty = 0 === lines.length;

  useEffect(() => {
    if (!empty) return;

    api
      .shoppingList()
      .then((response) => setCheckedListItems(response.items.filter((item) => item.checked)))
      // Unknown is not empty: the button is simply not offered.
      .catch(() => setCheckedListItems([]));
  }, [empty]);

  function retryResolve() {
    const ids =
      failed.current.size > 0
        ? Array.from(failed.current)
        : linesRef.current.filter((line) => !line.resolution).map((line) => line.id);
    void resolveLines(ids);
  }

  /** The name changes what the line is: the server is asked again, once the typing pauses. */
  function editName(id: string, name: string) {
    updateLine(id, (line) => ({ name, touched: touch(line, 'name'), decided: false }));

    const existing = nameTimers.current.get(id);
    if (existing) clearTimeout(existing);
    nameTimers.current.set(
      id,
      setTimeout(() => {
        nameTimers.current.delete(id);
        void resolveLines([id]);
      }, NAME_DEBOUNCE_MS),
    );
  }

  /** A unit or a storage changes what the server fills (family, estimate): asked again at once. */
  function editIdentity(id: string, patch: LinePatch) {
    updateLine(id, patch);
    void resolveLines([id]);
  }

  /** A field of the line took (`focused`) or left the focus: the line stays in `group` meanwhile. */
  function holdLine(id: string, group: LineGroup, focused: boolean) {
    const pending = releaseTimers.current.get(id);
    if (pending) {
      clearTimeout(pending);
      releaseTimers.current.delete(id);
    }

    if (focused) {
      setHeld((current) => (current[id] === group ? current : { ...current, [id]: group }));
      return;
    }

    releaseTimers.current.set(
      id,
      setTimeout(() => {
        releaseTimers.current.delete(id);
        setHeld((current) => {
          if (!(id in current)) return current;

          const released = { ...current };
          delete released[id];
          return released;
        });
      }, HOLD_RELEASE_MS),
    );
  }

  const closeDetails = useCallback(() => setDetailed(null), []);

  function remove(id: string) {
    haptics.removed();
    closeDetails();
    removeLine(id);
  }

  /** « Ce n'est pas de la nourriture » : the receipt line is set aside, learnt as such at the confirmation. */
  function ignore(id: string) {
    haptics.removed();
    closeDetails();
    ignoreLine(id);
  }

  /** « Garder »: the line comes back to resolve. */
  function restore(entry: ReceiptIgnoredLine) {
    haptics.tap();
    restoreIgnoredLine(entry);
  }

  const visibleLines = lines.filter((line) => !sending.includes(line.id));
  const { toDecide, ready } = groupLines(visibleLines, { hold: held });

  function confirmReturn() {
    if (0 === ready.length) return;

    const ids = ready.map((line) => line.id);
    const payload = ready.map(confirmPayloadFor);
    // What the receipt set aside is learnt with what it put away.
    const ignored = ignoredReceiptLines.map(({ store, rawLabel }) => ({ store, rawLabel }));
    const operationKey = returnOperationKey();
    const count = ready.length;

    setConfirmError(null);
    setLineErrors({});
    setSending(ids);
    setDone(count);
    haptics.tap();

    // Held five seconds, like every write of the application: « Annuler »
    // prevents the request rather than undoing it. See `Feedback.tsx`.
    commitWithUndo({
      message: `Rangé : ${products(count)}`,
      commit: async () => {
        try {
          // A replay (`replayed: true`) is the same success: nothing is written twice.
          await api.confirmGroceryReturn(payload, operationKey, ignored);
        } catch (exception) {
          // Nothing was written: each refused line gets its message, the key stays.
          if (exception instanceof ApiError && 422 === exception.status) {
            setLineErrors(Object.fromEntries(exception.lineErrors.map((entry) => [entry.lineKey, entry.message])));
          }
          throw exception;
        }

        completeReturn(ids);
        setSending([]);
        haptics.success();
      },
      onUndo: () => {
        setSending([]);
        setDone(null);
      },
      onFailed: (message) => {
        setSending([]);
        setDone(null);
        setConfirmError(message);
      },
    });
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));
  const now = new Date();

  if (null !== done) {
    const left = toDecide.length;

    return (
      <Screen
        ground="green"
        hero={<HeroPlate ground="green" dish="cutlery" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="green">{0 === left ? 'Tout est rangé' : "C'est rangé"}</BigTitle>
            <Lead ground="green">
              {`${products(done)} de plus dans vos placards.${0 === left ? '' : ` ${left > 1 ? `${left} attendent` : 'Un attend'} encore une réponse.`}`}
            </Lead>
          </>
        }
      >
        <Button label="Voir le plat du soir" onPress={() => router.dismissTo('/today')} />
        {left > 0 ? (
          <Button label={left > 1 ? `Répondre pour les ${left} derniers` : 'Répondre pour le dernier'} kind="quiet" onPress={() => setDone(null)} />
        ) : null}
        <Button label="Voir mes placards" kind="quiet" onPress={() => router.dismissTo('/(tabs)')} />
      </Screen>
    );
  }

  const ignored = ignoredReceiptLines.length > 0 ? <Ignored entries={ignoredReceiptLines} onRestore={restore} /> : null;

  if (empty) {
    const checked = checkedListItems.length;

    return (
      <Screen
        ground="coral"
        hero={<HeroPlate ground="coral" />}
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="coral">Rien à ranger</BigTitle>
            <Lead ground="coral">Scannez vos courses, ou partez de ce que vous avez coché sur la liste.</Lead>
          </>
        }
      >
        <Button label="Scanner mes courses" onPress={() => router.replace('/scan')} />
        <Button label="Photographier un ticket" kind="quiet" onPress={() => router.replace('/receipt')} />
        {checked > 0 ? (
          <Button label={`Reprendre ${products(checked)} de la liste`} kind="quiet" onPress={() => addListLines(checkedListItems)} />
        ) : null}
        {/* A line set aside by mistake must come back even once the basket is empty. */}
        {ignored}
      </Screen>
    );
  }

  const open = lines.find(({ id }) => id === detailed);
  const actions = (id: string) => ({
    onPatch: (patch: LinePatch) => updateLine(id, patch),
    onNameChange: (name: string) => editName(id, name),
    onIdentityChange: (patch: LinePatch) => editIdentity(id, patch),
    onRemove: () => remove(id),
  });

  if (undefined !== open) {
    return (
      <LineDetails
        line={open}
        reference={reference}
        error={lineErrors[open.id] ?? null}
        {...actions(open.id)}
        onIgnore={open.receipt ? () => ignore(open.id) : null}
        onClose={closeDetails}
      />
    );
  }

  const checking = resolving.length > 0;
  // Not answered for yet: nothing to ask about them, only to wait or to try again.
  const unknown = toDecide.filter(({ resolution }) => !resolution);
  const questions = toDecide.filter(({ resolution }) => resolution);
  // What was refused comes first: it is why the page came back.
  const refused = (id: string) => (id in lineErrors ? 0 : 1);
  const sorted = [...ready].sort((a, b) => refused(a.id) - refused(b.id));
  const shown = allReady ? sorted : sorted.slice(0, READY_SHOWN);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground="coral"
        top={<TopBar picto="close" onPress={close} />}
        zone={
          <>
            <BigTitle ground="coral" small>
              {0 === unknown.length
                ? basketTitle(questions.length)
                : null === resolveError
                  ? 'Je regarde votre panier'
                  : "Je n'ai pas pu vérifier le panier"}
            </BigTitle>
            {ready.length > 0 && questions.length > 0 ? (
              <Lead ground="coral">{`${products(ready.length)} ${ready.length > 1 ? 'sont déjà prêts' : 'est déjà prêt'}.`}</Lead>
            ) : null}
          </>
        }
      >
        {null !== confirmError ? <Notice>{confirmError}</Notice> : null}
        {null !== resolveError ? (
          <>
            <Notice>{`${resolveError} Votre panier est gardé sur ce téléphone.`}</Notice>
            <Button label="Vérifier à nouveau" kind="quiet" onPress={retryResolve} loading={checking} />
          </>
        ) : null}

        {questions.map((line) => (
          <QuestionCard
            key={line.id}
            line={line}
            reference={reference}
            checking={resolving.includes(line.id)}
            error={lineErrors[line.id] ?? null}
            {...actions(line.id)}
            onIgnore={line.receipt ? () => ignore(line.id) : null}
            onFocusChange={(focused) => holdLine(line.id, 'toDecide', focused)}
            onDetails={() => setDetailed(line.id)}
          />
        ))}

        {ready.length > 0 ? (
          <>
            <Button label={`Ranger ${products(ready.length)}`} onPress={confirmReturn} disabled={checking} />
            {toDecide.length > 0 ? (
              <Text style={[type.small, styles.muted, styles.center]}>
                {toDecide.length > 1 ? 'Les autres attendront ici votre réponse.' : "L'autre attendra ici votre réponse."}
              </Text>
            ) : null}
            <SectionTitle>Déjà prêts</SectionTitle>
            {shown.map((line) => (
              <View key={line.id}>
                <FoodRow
                  food={artFor(lineName(line))}
                  title={[lineName(line), lineAmount(line)].filter(Boolean).join(', ')}
                  detail={lineDetail(line, now)}
                  trailing={placeName(line.storageLocation)}
                  onPress={() => setDetailed(line.id)}
                />
                {lineErrors[line.id] ? <Notice>{lineErrors[line.id]}</Notice> : null}
              </View>
            ))}
            {ready.length > shown.length ? (
              <TextLink label={`Voir les ${ready.length - shown.length} autres`} onPress={() => setAllReady(true)} />
            ) : null}
          </>
        ) : null}

        {unknown.length > 0 ? (
          <>
            {null === resolveError ? <ActivityIndicator color={palette.ink} accessibilityLabel="Vérification du panier" /> : null}
            {unknown.map((line) => (
              <FoodRow
                key={line.id}
                food={'' === line.name.trim() ? 'box' : artFor(lineName(line))}
                title={'' === line.name.trim() ? 'Un produit sans nom' : lineName(line)}
                detail={null === resolveError ? undefined : 'Pas encore vérifié'}
                onPress={() => setDetailed(line.id)}
              />
            ))}
          </>
        ) : null}

        {ignored}
      </Screen>
    </KeyboardAvoidingView>
  );
}

/**
 * The lines of the receipt that are not food: the model or a learnt label set them
 * aside. Each can come back, and that answer is learnt too.
 */
function Ignored({ entries, onRestore }: { entries: ReceiptIgnoredLine[]; onRestore: (entry: ReceiptIgnoredLine) => void }) {
  return (
    <>
      <SectionTitle>Laissés de côté</SectionTitle>
      {entries.map((entry) => (
        <View key={`${entry.store ?? ''}|${entry.rawLabel}`} style={styles.ignored}>
          <FoodDot food="box" />
          <View style={styles.flex}>
            <Text style={[type.row, styles.ink]}>{entry.expandedName.trim() || entry.rawLabel}</Text>
            <Text style={[type.small, styles.muted]}>{entry.learned ? "Laissé de côté, comme d'habitude" : 'Pas de la nourriture, je crois'}</Text>
          </View>
          <Button label="Garder" kind="quiet" onPress={() => onRestore(entry)} style={styles.keep} />
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  center: { textAlign: 'center' },
  ignored: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  keep: { minHeight: target, borderRadius: target / 2 },
});
