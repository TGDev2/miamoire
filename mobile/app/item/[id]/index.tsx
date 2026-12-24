import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { api } from '../../../src/api/client';
import type { SpiceLevelValue, StockItem } from '../../../src/api/types';
import { useFeedback } from '../../../src/components/Feedback';
import { deadlineOf } from '../../../src/deadline';
import { Button, Choices, Counter, Field, Pair, TextLink } from '../../../src/design/controls';
import { artFor } from '../../../src/design/foods';
import { BigTitle, Dialog, FoodRow, Lead, Notice, Screen, SectionTitle, TopBar } from '../../../src/design/layout';
import { HeroPlate } from '../../../src/design/Plate';
import { Breakdown, Waiting } from '../../../src/design/states';
import { palette, type, type Ground } from '../../../src/design/tokens';
import { whenText } from '../../../src/dinner/tonight';
import * as haptics from '../../../src/haptics';
import { frenchNumber } from '../../../src/recipes/quantity';
import { parseQuantity } from '../../../src/recipes/usedFoods';
import { FoodGone } from '../../../src/stock/FoodGone';
import { SpiceLevels } from '../../../src/stock/SpiceLevels';
import { removals } from '../../../src/stock/removals';
import { amountText, capital, describe, nameInSentence, nameOf, shareOf } from '../../../src/stock/stockText';
import { useStockItem } from '../../../src/stock/useStockItem';

const SHARES = [
  { value: 'quarter', label: 'Un quart', ratio: 0.25 },
  { value: 'half', label: 'La moitié', ratio: 0.5 },
  { value: 'most', label: 'Presque tout', ratio: 0.85 },
] as const;

type Question = 'eaten' | 'more' | 'throw' | null;

function groundOf(item: StockItem, expired: boolean): Ground {
  if (item.spice) return 'yellow';
  if ('freezer' === item.storageLocation) return 'ice';
  return expired ? 'coral' : 'green';
}

/** A food: what there is, until when, and what can happen to it. */
export default function FoodScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { notify, commitWithUndo } = useFeedback();
  const { current, error, busy, run, load, keys } = useStockItem(id);

  const [question, setQuestion] = useState<Question>(null);
  const [share, setShare] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [count, setCount] = useState(1);
  const [unreadable, setUnreadable] = useState(false);
  const [level, setLevel] = useState<SpiceLevelValue | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  if ('loading' === current.state) return <Waiting ground="green" />;
  if ('gone' === current.state) return <FoodGone />;
  if ('failed' === current.state) {
    return <Breakdown title="Impossible d'ouvrir cet aliment" message={current.message} onRetry={() => void load()} onBack={back} />;
  }

  const { item } = current;
  const now = new Date();
  const name = nameOf(item);
  const { days, basis } = deadlineOf(item);
  const frozen = 'freezer' === item.storageLocation;
  const expired = !item.spice && 'frozen' !== basis && null !== days && days < 0;
  const ground = groundOf(item, expired);
  const empty = item.remainingQuantity <= 0;

  function ask(next: Question) {
    haptics.tap();
    setShare(null);
    setTyped('');
    setCount(1);
    setUnreadable(false);
    setQuestion(next);
  }

  /** Everything goes: said at once, written in five seconds, and the food leaves the list meanwhile. */
  function leave(gesture: string, message: string, action: (operationKey: string) => Promise<unknown>) {
    haptics.removed();
    removals.start(id);
    commitWithUndo({
      message,
      commit: async () => {
        try {
          await action(keys.keyFor(gesture));
          keys.succeeded(gesture);
          removals.done(id);
        } catch (exception) {
          keys.failed(gesture, exception);
          throw exception;
        }
      },
      onUndo: () => {
        keys.cancelled(gesture);
        removals.cancel(id);
      },
      onFailed: () => removals.cancel(id),
    });
    back();
  }

  const eaten = item.isDiscreteUnit ? count : (parseQuantity(typed) ?? 0);

  async function eat() {
    if (!(eaten > 0)) {
      setUnreadable(true);
      return;
    }
    setQuestion(null);
    if (eaten >= item.remainingQuantity) {
      leave('eat-all', `Tout mangé : ${name}`, (key) => api.consume(id, { mode: 'all' }, key));
      return;
    }
    const failed = await run(`eat-${eaten}`, (key) => api.consume(id, { mode: 'quantity', quantity: eaten }, key));
    if (null === failed) notify("C'est noté");
  }

  async function add() {
    const more = item.isDiscreteUnit ? count : (parseQuantity(typed) ?? 0);
    if (!(more > 0)) {
      setUnreadable(true);
      return;
    }
    setQuestion(null);
    const failed = await run(`add-${more}`, (key) => api.addQuantity(id, { quantity: more }, key));
    if (null === failed) notify("C'est ajouté");
  }

  const throwOut = () => {
    setQuestion(null);
    leave('throw', `Jeté : ${name}`, (key) => api.discard(id, key, 'Produit jeté'));
  };

  const eatAll = () => leave('eat-all', `Tout mangé : ${name}`, (key) => api.consume(id, { mode: 'all' }, key));

  async function move(place: 'freeze' | 'thaw') {
    const failed = await run(place, (key) =>
      'freeze' === place ? api.freezeStockItem(id, key) : api.updateStockItem(id, { storageLocation: 'fridge' }, key),
    );
    if (null === failed) notify('freeze' === place ? 'Au congélateur : la date ne presse plus' : 'Au frigo : à manger dans les 24 heures');
  }

  async function setAside() {
    const failed = await run('set-aside', (key) => api.archiveStockItem(id, key, 'Archivé depuis la fiche'));
    if (null !== failed) return;
    notify(`Mis de côté : ${name}`);
    back();
  }

  const unit = 'piece' === item.unit ? '' : item.unitLabel;
  // Thawed food is never frozen again, and the freezer does not turn a passed date back.
  const canFreeze = !frozen && !expired && !item.spice && null === item.thawedAt;
  const chosen = level ?? (item.spice && 'empty' !== item.spice.level ? item.spice.level : null);

  const toCorrect = () => router.push(`/item/${id}/correct`);

  return (
    <Screen
      ground={ground}
      hero={<HeroPlate ground={ground} dish="empty" food={artFor(name, Boolean(item.spice))} />}
      top={<TopBar onPress={back} />}
      zone={
        <>
          <BigTitle ground={ground}>{expired ? `${name} : date passée` : name}</BigTitle>
          <Lead ground={ground}>{describe(item, now)}</Lead>
        </>
      }
    >
      {null !== error ? <Notice>{error}</Notice> : null}

      {item.isArchived ? (
        <>
          <Notice tone="quiet">{"Mis de côté : il ne compte plus dans vos placards."}</Notice>
          <Button
            label="Le remettre dans mes placards"
            onPress={() => void run('restore', (key) => api.restoreStockItem(id, key))}
            loading={'restore' === busy}
          />
        </>
      ) : item.spice ? (
        <>
          <SectionTitle>Où en est le pot ?</SectionTitle>
          <SpiceLevels value={chosen} onChange={setLevel} />
          <Button
            label="Enregistrer"
            disabled={null === chosen || chosen === item.spice.level}
            loading={'level' === busy}
            onPress={() => {
              if (null === chosen) return;
              void run('level', (key) => api.correct(id, { spiceLevel: chosen }, key, item.revision)).then((failed) => {
                if (null === failed) notify("C'est noté");
              });
            }}
          />
          <Pair>
            <Button label="Pot terminé" kind="quiet" onPress={eatAll} />
            <Button label="Jeter" kind="loss" onPress={() => ask('throw')} />
          </Pair>
        </>
      ) : expired ? (
        <>
          <Button label="Jeter" onPress={() => ask('throw')} disabled={empty} />
          <Pair>
            <Button label="Déjà mangé" kind="quiet" onPress={eatAll} disabled={empty} />
            <Button label="Date fausse" kind="quiet" onPress={toCorrect} />
          </Pair>
        </>
      ) : (
        <>
          <Button label="En cuisiner ce soir" onPress={() => router.push(`/cook?finish=${encodeURIComponent(item.variant.key)}`)} disabled={empty} />
          <Pair>
            <Button label="Tout mangé" kind="quiet" onPress={eatAll} disabled={empty} />
            <Button label="Un peu mangé" kind="quiet" onPress={() => ask('eaten')} disabled={empty} />
          </Pair>
          <Pair>
            {frozen ? (
              <Button label="Décongeler" kind="quiet" onPress={() => void move('thaw')} loading={'thaw' === busy} />
            ) : canFreeze ? (
              <Button label="Congeler" kind="quiet" onPress={() => void move('freeze')} loading={'freeze' === busy} />
            ) : null}
            <Button label="Jeter" kind="loss" onPress={() => ask('throw')} disabled={empty} />
          </Pair>
          {frozen ? <Notice tone="quiet">{"Une fois décongelé, à manger dans les 24 heures. Ne le recongelez pas."}</Notice> : null}
        </>
      )}

      {item.siblings && item.siblings.length > 0 ? (
        <>
          <SectionTitle>Il y en a aussi</SectionTitle>
          {item.siblings.map((other) => (
            <FoodRow
              key={other.id}
              food={artFor(name)}
              title={amountText({ ...other, quantityIsEstimated: false })}
              detail={other.storageLocationLabel}
              trailing={null === other.expirationDate || null === other.daysUntilExpiration ? 'sans date' : whenText(other.daysUntilExpiration, other.expirationDate)}
              onPress={() => router.push(`/item/${other.id}`)}
            />
          ))}
        </>
      ) : null}

      <FoodRow title={item.spice ? 'Corriger la date' : 'Corriger la date ou la quantité'} onPress={toCorrect} />
      <FoodRow title="Modifier la fiche" detail={item.variant.brand ?? undefined} onPress={() => router.push(`/item/${id}/edit`)} />
      {item.spice || item.isArchived ? null : <FoodRow title="En ajouter" onPress={() => ask('more')} />}
      {item.isArchived ? null : <FoodRow title="Mettre de côté" detail="Il quitte vos placards sans être jeté" onPress={() => void setAside()} />}
      <FoodRow
        title="Ce qui s'est passé"
        detail={item.addedBy ? `Rangé par ${item.addedBy}` : undefined}
        onPress={() => router.push(`/item/${id}/history`)}
      />
      {item.note ? <Text style={[type.body, styles.ink]}>{item.note}</Text> : null}

      <Dialog visible={'eaten' === question} title="Combien en avez-vous mangé ?" onDismiss={() => setQuestion(null)}>
        {item.isDiscreteUnit ? (
          <Counter value={count} unit={unit} max={item.remainingQuantity} onChange={setCount} />
        ) : (
          <>
            <Choices
              options={SHARES}
              selected={null === share ? [] : [share]}
              onPress={(value) => {
                const ratio = SHARES.find((entry) => entry.value === value)?.ratio ?? 0;
                setShare(value);
                setUnreadable(false);
                setTyped(frenchNumber(shareOf(item, ratio)));
              }}
            />
            <Field
              label={`Ou précisément, en ${unit || 'nombre'}`}
              value={typed}
              keyboardType="decimal-pad"
              onChangeText={(value) => {
                setShare(null);
                setUnreadable(false);
                setTyped(value);
              }}
            />
          </>
        )}
        {unreadable ? <Notice>Dites-moi combien, même à peu près.</Notice> : null}
        {eaten > 0 ? (
          <Text style={[type.body, styles.ink]}>
            {eaten >= item.remainingQuantity ? "Il n'en restera plus." : `Il en restera ${frenchNumber(Math.round((item.remainingQuantity - eaten) * 100) / 100)}${unit ? ` ${unit}` : ''}.`}
          </Text>
        ) : null}
        <Button label="Enregistrer" onPress={() => void eat()} />
        <Button label="Annuler" kind="quiet" onPress={() => setQuestion(null)} />
      </Dialog>

      <Dialog visible={'more' === question} title="Combien en ajoutez-vous ?" onDismiss={() => setQuestion(null)}>
        {item.isDiscreteUnit ? (
          <Counter value={count} unit={unit} onChange={setCount} />
        ) : (
          <Field label={`En ${unit}`} value={typed} keyboardType="decimal-pad" onChangeText={setTyped} />
        )}
        {unreadable ? <Notice>Dites-moi combien, même à peu près.</Notice> : null}
        <Text style={[type.small, styles.muted]}>{"Pour d'autres courses, avec une autre date, rangez-les à part."}</Text>
        <Button label="Ajouter" onPress={() => void add()} />
        <TextLink
          label="Ranger d'autres courses"
          onPress={() => {
            setQuestion(null);
            router.push('/add');
          }}
        />
      </Dialog>

      <Dialog visible={'throw' === question} title={`Jeter ${nameInSentence(item)} ?`} onDismiss={() => setQuestion(null)}>
        <Text style={[type.body, styles.ink]}>
          {item.spice ? 'Le pot quitte vos placards.' : `${capital(amountText(item))} ${item.displayQuantity >= 2 ? 'quittent' : 'quitte'} vos placards.`} Il en restera une trace dans son histoire.
        </Text>
        <Button label="Jeter" kind="final" onPress={throwOut} />
        <Button label="Garder" kind="quiet" onPress={() => setQuestion(null)} />
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
});
