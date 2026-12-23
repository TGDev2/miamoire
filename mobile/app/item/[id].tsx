import DateTimePicker from '@react-native-community/datetimepicker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ApiError, api, generateOperationKey } from '../../src/api/client';
import { keepsOperationKey } from '../../src/api/operationKeys';
import type { ProductCutValue, Reference, StockItem, StockMovement } from '../../src/api/types';
import { confirmCutMerge } from '../../src/components/CutPicker';
import { useFeedback } from '../../src/components/Feedback';
import { SpiceGauge } from '../../src/components/SpiceGauge';
import { ADJUSTABLE_LEVELS, levelGauge } from '../../src/spices/spiceDisplay';
import * as haptics from '../../src/haptics';

type ReferenceUnit = Reference['units'][number];

/**
 * Les seules actions qui lisent le champ « Quantité », et donc les seules qui
 * ont le droit de le vider.
 *
 * Toute écriture le remettait à zéro, sans rapport avec ce qu'elle faisait :
 * taper « 250 » puis cocher la puce « Surgelé » effaçait les 250.
 */
const CONSUMES_AMOUNT = new Set(['consume-quantity', 'add-quantity', 'correct-quantity']);

/** Assez pour « que s'est-il passé récemment sur ce lot ? ». Le reste se déplie. */
const HISTORY_PREVIEW = 8;
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorBanner,
  Field,
  Loader,
  SectionTitle,
  Stamp,
  StampHero,
  formatDisplayDate,
  toIsoDate,
} from '../../src/components/ui';
import { deadlineOf, deadlineOfSibling } from '../../src/deadline';
import { colors, font, radius, spacing, statusPresentation, text, thermal, thermalFor } from '../../src/theme';

export default function StockItemScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { notify, commitWithUndo } = useFeedback();

  const [item, setItem] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [reference, setReference] = useState<Reference | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * L'identifiant de l'action en cours, et non un booléen.
   *
   * Un seul drapeau mettait les cinquante cibles de l'écran à 40 % d'opacité
   * sans jamais dire laquelle travaillait : l'écran se figeait sans raison
   * apparente. Le bouton concerné porte maintenant son propre indicateur.
   */
  const [busy, setBusy] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  /** Date d'achat facultative pour « Ajouter une quantité » : `null` affirme implicitement le même achat. */
  const [addPurchaseDate, setAddPurchaseDate] = useState<string | null>(null);
  const [showAddDatePicker, setShowAddDatePicker] = useState(false);
  /** Unité choisie mais pas encore appliquée : elle attend une quantité. */
  const [pendingUnit, setPendingUnit] = useState<ReferenceUnit | null>(null);
  const [pendingQuantity, setPendingQuantity] = useState('');
  const [fullHistory, setFullHistory] = useState(false);

  /**
   * Une clé par geste, conservée tant qu'une coupure réseau peut le faire
   * rejouer : le bouton pressé deux fois de suite après une panne de réseau
   * ne doit pas déduire deux fois. Elle n'est libérée qu'au succès, ou après
   * une réponse tranchée du serveur (`keepsOperationKey`) : un délai dépassé
   * ou une passerelle en panne ne disent pas que rien n'a été écrit.
   */
  const operationKeys = useRef(new Map<string, string>());

  function operationKeyFor(actionId: string): string {
    const existing = operationKeys.current.get(actionId);
    if (existing) return existing;

    const key = generateOperationKey();
    operationKeys.current.set(actionId, key);
    return key;
  }

  const load = useCallback(async () => {
    try {
      const [detail, history, ref] = await Promise.all([
        api.stockItem(id),
        api.movements(id),
        api.reference(),
      ]);
      setItem(detail);
      setEditName(detail.variant.name);
      setMovements(history.movements);
      setReference(ref);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Chargement impossible.');
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * Enveloppe commune : porte la clé d'opération du geste, exécute l'action,
   * rafraîchit, remonte l'erreur métier.
   *
   * Un 409 signifie que le lot a changé entre la lecture et l'écriture — une
   * correction fondée sur une révision périmée, ou un verrou qui a fait
   * attendre puis a découvert un état différent. On recharge le lot avant de
   * dire pourquoi, plutôt que de laisser l'écran mentir sur ce qu'il contient.
   */
  async function run(actionId: string, action: (operationKey: string) => Promise<unknown>) {
    setError(null);
    setBusy(actionId);
    const operationKey = operationKeyFor(actionId);

    try {
      await action(operationKey);
      operationKeys.current.delete(actionId);
      await load();

      // Seules les actions qui LISENT ces champs les vident. Cocher « Surgelé »
      // effaçait le « 250 » qu'on venait de taper dans « Consommer ».
      if (CONSUMES_AMOUNT.has(actionId)) setAmount('');
      if ('add-quantity' === actionId) setAddPurchaseDate(null);
    } catch (exception) {
      // Panne de transport, délai dépassé, passerelle ou réponse illisible : le
      // serveur a peut-être écrit, la même clé sert au prochain essai. Toute
      // autre réponse est déjà tranchée par le serveur.
      if (!keepsOperationKey(exception)) {
        operationKeys.current.delete(actionId);
      }

      if (exception instanceof ApiError && exception.status === 409) {
        await load();
        setError('Quelqu\'un du foyer vient de modifier cet aliment. Vérifiez, puis recommencez si besoin.');
      } else {
        setError(exception instanceof Error ? exception.message : 'Action impossible.');
      }
    } finally {
      setBusy(null);
    }
  }

  /**
   * A cut that joins a food already in stock is refused until the user
   * chooses to merge: the refusal is then not an error, but a question.
   */
  async function changeCut(cut: ProductCutValue | null, merge = false) {
    await run(`cut-${cut ?? 'none'}${merge ? '-merge' : ''}`, async (operationKey) => {
      try {
        await api.updateStockItem(id, merge ? { cut, mergeIfExists: true } : { cut }, operationKey);
      } catch (exception) {
        if (!confirmCutMerge(exception, () => void changeCut(cut, true))) throw exception;
      }
    });
  }

  function parsedAmount(): number | null {
    const value = Number(amount.replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /**
   * Archiver, pas supprimer — ni jeter.
   *
   * Le `DELETE` physique effaçait les mouvements en cascade : l'historique
   * disparaissait précisément dans le cas où il aurait servi — « qui a retiré ce
   * lot, et que restait-il dessus ? ». L'archivage a ensuite mis la quantité à
   * zéro, ce qui revenait à jeter ce qu'on prétendait ranger. Il ne touche plus
   * à rien : « Jeter le produit », juste au-dessus, est le geste qui déclare une
   * perte, et c'est le seul.
   */
  function archive() {
    void run('archive', async (operationKey) => {
      await api.archiveStockItem(id, operationKey, 'Archivé depuis la fiche');
      notify('Lot archivé — retrouvable dans « Archives »');
      router.back();
    });
  }

  /**
   * Déclarer une perte est définitif, et l'API n'a pas d'inverse : c'est le seul
   * geste de cet écran qui mérite qu'on s'arrête. Il partait en un appui, à côté
   * d'un archivage réversible qui, lui, en demandait deux.
   */
  function confirmDiscard() {
    Alert.alert(
      'Jeter ce produit ?',
      `Vous déclarez une perte de ${item?.displayQuantity} ${item?.displayUnit}. Le lot quitte l'inventaire et son historique la garde en mémoire. C'est définitif.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Jeter',
          style: 'destructive',
          onPress: () => {
            haptics.removed();
            void run('discard', async (operationKey) => {
              await api.discard(id, operationKey, 'Produit jeté');
              notify('Produit jeté');
            });
          },
        },
      ],
    );
  }

  if (!item) {
    return error ? (
      <View style={styles.container}>
        <ErrorBanner message={error} />
      </View>
    ) : (
      <Loader label="Chargement de la fiche" />
    );
  }

  const presentation = statusPresentation[item.status] ?? statusPresentation.sealed;
  const deadline = deadlineOf(item);
  const level = thermalFor(deadline.days, deadline.basis);
  const visibleMovements = fullHistory ? movements : movements.slice(0, HISTORY_PREVIEW);

  /**
   * Un produit frais n'a pas d'emballage, donc pas d'exemplaire à entamer ni à
   * refermer. Tout le vocabulaire du conditionnement disparaît pour lui : parler
   * d'« exemplaire entamé » à propos d'une courgette ne décrit rien de réel, et
   * proposer de la « refermer » propose un geste qui n'existe pas.
   *
   * Le modèle de stock, lui, ne change pas : une courgette est un exemplaire
   * d'une pièce, ce qui rend l'état « entamé » naturellement inatteignable pour
   * un aliment compté (voir `add.tsx`).
   */
  const isFresh = item.variant.nature === 'fresh';

  // Deux unités d'une même famille se convertissent ; entre familles, il faut redonner la quantité.
  // Cinq niveaux d'un appui ; le serveur les sert, et l'application les connaît si elle parle à un ancien serveur.
  const spiceLevelOptions =
    reference?.spiceLevels?.map((option) => ({ value: option.value, label: option.label })) ??
    ADJUSTABLE_LEVELS.map((value) => ({ value, label: levelGauge(value)?.label ?? value }));
  const currentUnitFamily = reference?.units.find((option) => option.value === item.unit)?.family;
  const traitLabels = (reference?.productTraits ?? [])
    .filter((option) => item.variant.traits.includes(option.value))
    .map((option) => option.label);

  // Le serveur dit lesquelles ont un sens pour cet aliment ; la référence donne
  // leurs libellés. Une découpe déjà posée reste proposée même si le lexique a
  // changé d'avis depuis — sans quoi elle deviendrait incorrigeable.
  const cutOptions = (reference?.productCuts ?? []).filter(
    (option) =>
      item.variant.plausibleCuts.includes(option.value) || item.variant.cut === option.value,
  );

  const facts = [
    item.storageLocationLabel,
    item.addedBy ? `enregistré par ${item.addedBy}` : null,
    item.variant.cutLabel,
    ...traitLabels,
  ].filter(Boolean);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <ErrorBanner message={error} />

      <Card level={level}>
        <View style={styles.headerRow}>
          <View style={styles.flex}>
            <Text style={text.title}>{item.variant.name}</Text>
            {item.variant.brand ? (
              <Text style={[text.small, styles.brand]}>{item.variant.brand}</Text>
            ) : null}
          </View>
          <Badge label={presentation.label} level={presentation.level} />
        </View>

        {/* Deux mesures du même lot, côte à côte : ce qu'il en reste, et ce
            qu'il reste de temps pour l'utiliser. */}
        <View style={styles.gauges}>
          <View style={styles.gauge}>
            {item.spice ? (
              <SpiceGauge level={item.spice.level} large />
            ) : (
              <Text style={styles.gaugeValue}>
                {item.quantityIsEstimated ? '~' : ''}
                {item.displayQuantity} {item.displayUnit}
              </Text>
            )}
            {/* Même voix que la légende du cachet, en face : deux mesures
                lues côte à côte ne doivent pas parler deux langues. */}
            <Text style={[text.small, styles.gaugeCaption]}>
              {item.spice ? 'Niveau du pot' : item.quantityIsEstimated ? 'Quantité estimée' : 'Disponible'}
            </Text>
          </View>
          <View style={styles.gaugeRule} />
          <View style={styles.gauge}>
            <StampHero days={deadline.days} date={deadline.date} estimated={deadline.estimated} basis={deadline.basis} />
          </View>
        </View>

        <Text style={[text.small, styles.facts]}>{facts.join(' · ')}</Text>
        <Text style={[text.small, styles.facts]}>{effectiveUseByText(item)}</Text>
        {item.note ? <Text style={[text.body, styles.note]}>{item.note}</Text> : null}
      </Card>

      {/* Un lot n'est pas un tas : trois sachets de 500 g dont un entamé ne
          se résument pas à « 1,25 kg ». Voir quel exemplaire est ouvert évite
          d'en déballer un second alors qu'il en reste dans le premier. */}
      {item.packages.length > 0 && !isFresh ? (
        <>
          <SectionTitle>Exemplaires</SectionTitle>
          <View style={styles.packages}>
            {item.packages.map((entry) => (
              <View
                key={`package-${entry.position}`}
                style={[styles.package, entry.opened && styles.packageOpened]}
              >
                <Text style={[text.label, entry.opened && styles.packageStateOpened]}>
                  {entry.opened ? 'Entamé' : 'Fermé'}
                </Text>
                <Text style={styles.packageQuantity}>
                  {formatNumber(entry.remaining)} {item.unitLabel}
                </Text>
              </View>
            ))}
          </View>
          <Text style={[text.small, styles.help]}>{packagingHint(item)}</Text>
        </>
      ) : null}

      {/* Les autres lots du même aliment : c'est ce qui permet de choisir le bon
          plutôt que de gonfler celui-ci avec une date qui ne lui correspond pas. */}
      {item.siblings && item.siblings.length > 0 ? (
        <>
          <SectionTitle>Autres lots de cet aliment</SectionTitle>
          <Text style={[text.small, styles.help]}>
            Le lot qui périme le plus tôt est consommé en premier. Pour un achat avec une autre
            date, ajoutez un lot plutôt que d'augmenter celui-ci.
          </Text>
          {item.siblings.map((sibling) => {
            const siblingDeadline = deadlineOfSibling(sibling);

            return (
              <Pressable
                key={sibling.id}
                style={({ pressed }) => [styles.sibling, pressed && styles.siblingPressed]}
                onPress={() => router.push(`/item/${sibling.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`Autre lot : ${sibling.displayQuantity} ${sibling.displayUnit}, ${
                  sibling.expirationDate
                    ? `${sibling.expirationIsEstimated ? 'estimé' : 'à consommer avant'} le ${formatDisplayDate(sibling.expirationDate)}`
                    : 'sans date'
                }, ${sibling.storageLocationLabel}`}
                accessibilityHint="Ouvre la fiche de ce lot"
              >
                <View style={styles.flex}>
                  <Text style={styles.siblingQuantity}>
                    {sibling.displayQuantity} {sibling.displayUnit}
                  </Text>
                  <Text style={[text.small, styles.siblingMeta]}>
                    {sibling.expirationDate
                      ? `${sibling.expirationIsEstimated ? 'estimé' : 'avant'} le ${formatDisplayDate(sibling.expirationDate)}`
                      : 'sans date'}{' '}
                    · {sibling.storageLocationLabel}
                  </Text>
                </View>
                <Stamp
                  days={siblingDeadline.days}
                  date={siblingDeadline.date}
                  estimated={siblingDeadline.estimated}
                  decorative
                />
              </Pressable>
            );
          })}
        </>
      ) : null}

      <SectionTitle>Consommer</SectionTitle>

      {item.isDiscreteUnit ? (
        <View style={styles.unitStepper}>
          <Pressable
            style={({ pressed }) => [styles.unitButton, pressed && styles.unitButtonPressed]}
            onPress={() =>
              run('consume-units', (operationKey) => api.consume(id, { mode: 'units', delta: -1 }, operationKey))
            }
            disabled={null !== busy}
            accessibilityRole="button"
            accessibilityLabel={`Consommer un ${item.unitLabel}`}
            accessibilityState={{ disabled: null !== busy }}
          >
            <Text style={styles.unitGlyph} importantForAccessibility="no">
              −1
            </Text>
          </Pressable>
          <Text
            style={styles.unitValue}
            accessibilityLabel={`Il reste ${item.remainingQuantity} ${item.unitLabel}`}
          >
            {item.remainingQuantity} {item.unitLabel}
          </Text>
          <Pressable
            style={({ pressed }) => [styles.unitButton, pressed && styles.unitButtonPressed]}
            onPress={() =>
              run('add-unit', (operationKey) => api.addQuantity(id, { quantity: 1 }, operationKey))
            }
            disabled={null !== busy}
            accessibilityRole="button"
            accessibilityLabel={`Ajouter un ${item.unitLabel}`}
            accessibilityState={{ disabled: null !== busy }}
          >
            <Text style={styles.unitGlyph} importantForAccessibility="no">
              +1
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.amountRow}>
        <TextInput
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder={`Quantité en ${item.unitLabel}`}
          placeholderTextColor={colors.inkMuted}
          accessibilityLabel={`Quantité en ${item.unitLabel}`}
          style={styles.amountInput}
        />
        <Button
          label="Consommer"
          onPress={() => {
            const value = parsedAmount();
            if (value === null) {
              setError('Indiquez une quantité valide.');
              return;
            }
            run('consume-quantity', (operationKey) =>
              api.consume(id, { mode: 'quantity', quantity: value }, operationKey),
            );
          }}
          disabled={null !== busy}
          loading={'consume-quantity' === busy}
        />
      </View>

      <View style={styles.actionGrid}>
        <Button
          label="Tout consommer"
          variant="secondary"
          // Vider le lot d'un coup est aussi définitif que le jeter : la
          // pastille d'annulation le rend réversible sans ajouter de tap.
          onPress={() => {
            haptics.removed();
            const label = item.variant.culinaryLabel;
            commitWithUndo({
              message: `${label} — tout consommé`,
              commit: async () => {
                try {
                  await api.consume(id, { mode: 'all' }, operationKeyFor('consume-all'));
                  operationKeys.current.delete('consume-all');
                  await load();
                } catch (failure) {
                  // `commitWithUndo` only passes the message on: the key is decided here.
                  if (!keepsOperationKey(failure)) operationKeys.current.delete('consume-all');
                  throw failure;
                }
              },
              onFailed: setError,
            });
          }}
          disabled={null !== busy}
        />
        {/* Un produit frais compté se retire déjà à l'unité par le −1 ci-dessus :
            « retirer un exemplaire » ferait deux boutons pour un seul geste. */}
        {isFresh && item.isDiscreteUnit ? null : (
          <Button
            label={isFresh ? 'Retirer une portion' : 'Retirer un exemplaire'}
            variant="secondary"
            onPress={() =>
              run('consume-package', (operationKey) => api.consume(id, { mode: 'package' }, operationKey))
            }
            disabled={null !== busy}
            loading={'consume-package' === busy}
          />
        )}
        {/* Le geste porte sur UN exemplaire : ouvrir un lot de trois sachets
            n'en entame qu'un, les deux autres restent scellés. Sans objet sur un
            produit frais, qui n'a pas d'emballage. */}
        {isFresh ? null : (
          <Button
            label={item.isOpened ? 'Refermer l\'exemplaire entamé' : 'Entamer un exemplaire'}
            variant="secondary"
            onPress={() =>
              run('toggle-opened', (operationKey) => api.setOpened(id, !item.isOpened, operationKey))
            }
            disabled={null !== busy}
            loading={'toggle-opened' === busy}
          />
        )}
        <Button
          label="Ajouter une quantité"
          variant="secondary"
          onPress={() => {
            const value = parsedAmount();
            if (value === null) {
              setError('Saisissez d\'abord une quantité dans le champ ci-dessus.');
              return;
            }
            run('add-quantity', (operationKey) =>
              api.addQuantity(
                id,
                { quantity: value, purchaseDate: addPurchaseDate ?? undefined },
                operationKey,
              ),
            );
          }}
          disabled={null !== busy}
        />
      </View>

      {/* Distinct de « Refermer », juste au-dessus : celui-ci garde la trace de
          l'exemplaire entamé, ce geste-ci l'efface — réservé à une vraie erreur
          de saisie, pas à un simple couvercle remis en place. */}
      {item.isOpened && !isFresh ? (
        <Button
          label="Corriger : annuler l'ouverture"
          variant="ghost"
          onPress={() =>
            Alert.alert(
              'Annuler l\'ouverture ?',
              'À utiliser seulement si ce lot n\'a jamais été réellement entamé — une erreur de saisie. Pour simplement remettre le couvercle, utilisez plutôt « Refermer l\'exemplaire entamé ».',
              [
                { text: 'Annuler', style: 'cancel' },
                {
                  text: 'Confirmer',
                  style: 'destructive',
                  onPress: () =>
                    run('cancel-opening', (operationKey) => api.cancelOpening(id, operationKey)),
                },
              ],
            )
          }
          disabled={null !== busy}
          style={styles.spaced}
        />
      ) : null}

      {/* Un lot est homogène : un ajout dont la date d'achat diffère de celle
          déjà connue est refusé plutôt que mélangé — c'est ce champ qui permet
          de le déclarer, et donc au serveur de le vérifier. */}
      <Pressable
        onPress={() => setShowAddDatePicker(true)}
        accessibilityRole="button"
        accessibilityLabel={
          addPurchaseDate
            ? `Date d'achat de cet ajout : ${formatDisplayDate(addPurchaseDate)}`
            : 'Préciser la date d\'achat de cet ajout'
        }
        style={styles.addDateTrigger}
      >
        <Text style={text.small}>
          {addPurchaseDate
            ? `Date d'achat de cet ajout : ${formatDisplayDate(addPurchaseDate)}`
            : 'Cet ajout vient d\'un autre achat ? Préciser sa date'}
        </Text>
      </Pressable>
      {addPurchaseDate ? (
        <Pressable
          onPress={() => setAddPurchaseDate(null)}
          accessibilityRole="button"
          accessibilityLabel="Retirer cette date d'achat"
        >
          <Text style={styles.clearText}>Retirer cette date</Text>
        </Pressable>
      ) : null}
      {showAddDatePicker ? (
        <DateTimePicker
          value={addPurchaseDate ? new Date(addPurchaseDate) : new Date()}
          mode="date"
          onChange={(event, selected) => {
            setShowAddDatePicker(false);
            if (event.type === 'set' && selected) {
              setAddPurchaseDate(toIsoDate(selected));
            }
          }}
        />
      ) : null}

      <SectionTitle>{item.spice ? 'Niveau du pot' : 'Corriger la quantité'}</SectionTitle>
      <Text style={[text.small, styles.help]}>
        {item.spice
          ? 'Un appui règle le niveau du pot, sans avoir à le peser.'
          : "Vous ne savez pas exactement ce qu'il reste ? Choisissez une estimation."}
      </Text>
      <View style={styles.chips}>
        {item.spice
          ? spiceLevelOptions.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={item.spice?.level === option.value}
                onPress={() =>
                  run(`correct-spice-${option.value}`, (operationKey) =>
                    api.correct(id, { spiceLevel: option.value }, operationKey, item.revision),
                  )
                }
              />
            ))
          : reference?.fillLevels.map((fillLevel) => (
              <Chip
                key={fillLevel.value}
                label={fillLevel.label}
                selected={false}
                onPress={() =>
                  run(`correct-fill-${fillLevel.value}`, (operationKey) =>
                    api.correct(id, { fillLevel: fillLevel.value }, operationKey, item.revision),
                  )
                }
              />
            ))}
      </View>
      {item.spice ? null : (
        <Button
          label="Corriger avec la quantité saisie"
          variant="secondary"
          onPress={() => {
            const value = parsedAmount();
            if (value === null) {
              setError('Saisissez la quantité exacte dans le champ « Consommer » ci-dessus.');
              return;
            }
            run('correct-quantity', (operationKey) =>
              api.correct(id, { quantity: value }, operationKey, item.revision),
            );
          }}
          disabled={null !== busy}
          loading={'correct-quantity' === busy}
        />
      )}

      <SectionTitle>Modifier</SectionTitle>
      {editing ? (
        <Card>
          <Field
            label="Nom dans mon foyer"
            value={editName}
            onChangeText={setEditName}
            hint={
              item.variant.catalogName && item.variant.catalogName !== item.variant.name
                ? `Fiche partagée : « ${item.variant.catalogName} ». La renommer ici ne change rien pour les autres foyers.`
                : 'Ce nom n\'existe que dans votre foyer.'
            }
          />

          <Text style={[text.label, styles.editLabel]}>Emplacement</Text>
          <View style={styles.chips}>
            {reference?.storageLocations.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={item.storageLocation === option.value}
                onPress={() =>
                  run(`location-${option.value}`, (operationKey) =>
                    api.updateStockItem(id, { storageLocation: option.value }, operationKey),
                  )
                }
              />
            ))}
          </View>

          <Text style={[text.label, styles.editLabel]}>Unité</Text>
          <Text style={[text.small, styles.help]}>
            Une unité choisie par erreur se répare ici. Passer d'une masse à des unités n'a pas
            d'équivalence : la quantité restante doit alors être redonnée.
          </Text>
          <View style={styles.chips}>
            {reference?.units.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={item.unit === option.value}
                onPress={() => {
                  if (item.unit === option.value) return;

                  if (option.family === currentUnitFamily) {
                    setPendingUnit(null);
                    run(`unit-${option.value}`, (operationKey) =>
                      api.changeUnit(id, option.value as StockItem['unit'], undefined, operationKey, item.revision),
                    );
                    return;
                  }

                  setPendingUnit(option);
                  setPendingQuantity(String(item.remainingQuantity));
                }}
              />
            ))}
          </View>

          {pendingUnit ? (
            <View style={styles.pendingUnit}>
              <Field
                label={`Quantité restante en ${pendingUnit.label}`}
                value={pendingQuantity}
                onChangeText={setPendingQuantity}
                keyboardType="decimal-pad"
                hint={`Combien reste-t-il réellement, exprimé en ${pendingUnit.label} ?`}
              />
              <View style={styles.pendingRow}>
                <Button
                  label={`Passer en ${pendingUnit.label}`}
                  onPress={() => {
                    const value = Number(pendingQuantity.replace(',', '.'));
                    if (!Number.isFinite(value) || value < 0) {
                      setError('Indiquez une quantité valide.');
                      return;
                    }
                    const unit = pendingUnit.value as StockItem['unit'];
                    setPendingUnit(null);
                    run('unit-pending', (operationKey) =>
                      api.changeUnit(id, unit, value, operationKey, item.revision),
                    );
                  }}
                  disabled={null !== busy}
                  loading={'unit-pending' === busy}
                  style={styles.flex}
                />
                <Button label="Annuler" variant="ghost" onPress={() => setPendingUnit(null)} />
              </View>
            </View>
          ) : null}

          {/* La nature décide de ce que cette fiche montre — exemplaires ou non —
              et du rang de l'aliment quand on demande une recette : un légume frais
              passe devant une conserve. La corriger ici la fixe définitivement. */}
          <Text style={[text.label, styles.editLabel]}>Nature de l'aliment</Text>
          <Text style={[text.small, styles.help]}>
            Un produit frais se dégrade dès l'achat et n'a pas d'emballage à entamer ; les recettes
            le proposent en priorité.
          </Text>
          <View style={styles.chips}>
            {(['fresh', 'packaged'] as const).map((option) => (
              <Chip
                key={option}
                label={option === 'fresh' ? 'Produit frais' : 'Produit conditionné'}
                selected={item.variant.nature === option}
                onPress={() =>
                  run(`nature-${option}`, (operationKey) =>
                    api.updateStockItem(id, { nature: option }, operationKey),
                  )
                }
              />
            ))}
          </View>

          <Text style={[text.label, styles.editLabel]}>État du produit</Text>
          <Text style={[text.small, styles.help]}>
            Ce que les recettes doivent savoir : une conserve ne s'épluche pas, un surgelé se
            décongèle.
          </Text>
          <View style={styles.chips}>
            {reference?.productTraits.map((option) => {
              const selected = item.variant.traits.includes(option.value);

              return (
                <Chip
                  key={option.value}
                  label={option.label}
                  selected={selected}
                  onPress={() =>
                    run(`trait-${option.value}`, (operationKey) =>
                      api.updateStockItem(
                        id,
                        {
                          traits: selected
                            ? item.variant.traits.filter((trait) => trait !== option.value)
                            : [...item.variant.traits, option.value],
                        },
                        operationKey,
                      ),
                    )
                  }
                />
              );
            })}
          </View>

          {/* Absente pour un aliment dont la forme ne change rien : le serveur
              renvoie alors `plausibleCuts` vide, et la question ne se pose pas. */}
          {cutOptions.length > 0 ? (
            <>
              <Text style={[text.label, styles.editLabel]}>Découpe</Text>
              <Text style={[text.small, styles.help]}>
                C'est elle qui décide de la cuisson : une escalope se saisit trois minutes par
                face, de l'émincé saute deux minutes à feu vif.
              </Text>
              <View style={styles.chips}>
                {cutOptions.map((option) => {
                  const selected = item.variant.cut === option.value;

                  return (
                    <Chip
                      key={option.value}
                      label={option.label}
                      selected={selected}
                      onPress={() => void changeCut(selected ? null : option.value)}
                    />
                  );
                })}
              </View>
            </>
          ) : null}

          <Text style={[text.label, styles.editLabel]}>Date de péremption</Text>
          <View style={styles.dateRow}>
            <Pressable
              style={({ pressed }) => [styles.dateButton, pressed && styles.dateButtonPressed]}
              onPress={() => setShowPicker(true)}
              accessibilityRole="button"
              accessibilityLabel={
                item.expirationDate
                  ? `Date de péremption : ${formatDisplayDate(item.expirationDate)}`
                  : 'Aucune date de péremption'
              }
              accessibilityHint="Ouvre le sélecteur de date"
            >
              <Text style={text.body}>
                {item.expirationDate ? formatDisplayDate(item.expirationDate) : 'Aucune date'}
              </Text>
            </Pressable>
            {item.expirationDate ? (
              <Pressable
                onPress={() =>
                  run('clear-expiration', (operationKey) =>
                    api.updateStockItem(id, { expirationDate: null }, operationKey),
                  )
                }
                accessibilityRole="button"
                accessibilityLabel="Effacer la date de péremption"
              >
                <Text style={styles.clearText}>Effacer</Text>
              </Pressable>
            ) : null}
          </View>
          {/* Fruits, légumes, restes : rien n'est imprimé. La date est alors déduite
              de l'aliment, de son état et de l'endroit où il est rangé — et signalée
              comme estimée. */}
          <Button
            label="Pas de date imprimée : estimer la fraîcheur"
            variant="secondary"
            onPress={() =>
              run('estimate-expiration', (operationKey) =>
                api.updateStockItem(id, { estimateExpiration: true }, operationKey),
              )
            }
            disabled={null !== busy}
            loading={'estimate-expiration' === busy}
            style={styles.spaced}
          />

          {showPicker ? (
            <DateTimePicker
              value={item.expirationDate ? new Date(item.expirationDate) : new Date()}
              mode="date"
              onChange={(event, selected) => {
                setShowPicker(false);
                if (event.type === 'set' && selected) {
                  run('set-expiration', (operationKey) =>
                    api.updateStockItem(id, { expirationDate: toIsoDate(selected) }, operationKey),
                  );
                }
              }}
            />
          ) : null}

          <Button
            label="Enregistrer le nom"
            onPress={() =>
              run('rename', (operationKey) => api.updateStockItem(id, { name: editName }, operationKey))
            }
            disabled={null !== busy}
            loading={'rename' === busy}
            style={styles.spaced}
          />
          <Button label="Fermer" variant="ghost" onPress={() => setEditing(false)} style={styles.spaced} />
        </Card>
      ) : (
        <Button
          label="Modifier cet aliment"
          variant="secondary"
          icon="pencil-outline"
          onPress={() => setEditing(true)}
        />
      )}

      {/* Freezing stops the clock, it does not turn it back: on a lot whose date
          has already passed, the button would promise what it cannot do. And
          thawed food is never refrozen. */}
      {!item.isArchived &&
      item.remainingQuantity > 0 &&
      'freezer' !== item.storageLocation &&
      'expired' !== item.status &&
      null === item.thawedAt ? (
        <Button
          label="Congeler"
          variant="secondary"
          onPress={() =>
            run('freeze', async (operationKey) => {
              await api.freezeStockItem(id, operationKey);
              notify('Au congélateur : la date ne presse plus');
            })
          }
          disabled={null !== busy}
          loading={'freeze' === busy}
          style={styles.spaced}
        />
      ) : null}

      {/* Les deux gardes de cet écran étaient à l'envers : « Jeter » et « Tout
          consommer » — irréversibles, sans inverse côté serveur — partaient en
          un seul appui, tandis qu'« Archiver », documenté juste au-dessus comme
          ne touchant à rien, exigeait une confirmation. */}
      <SectionTitle>Retirer</SectionTitle>
      <Button
        label="Jeter le produit"
        variant="danger"
        onPress={confirmDiscard}
        disabled={null !== busy || item.remainingQuantity <= 0}
        loading={'discard' === busy}
      />
      {item.isArchived ? (
        <Button
          label="Restaurer ce lot"
          variant="secondary"
          onPress={() => run('restore', (operationKey) => api.restoreStockItem(id, operationKey))}
          style={styles.spaced}
        />
      ) : (
        <Button
          label="Archiver la ligne"
          variant="ghost"
          onPress={archive}
          disabled={null !== busy}
          loading={'archive' === busy}
          style={styles.spaced}
        />
      )}

      {/* L'API ne pagine pas les mouvements et cette rubrique est la dernière :
          un lot manipulé tous les jours pendant des mois montait des centaines
          de vues qu'il fallait traverser pour atteindre le bas de la page. Les
          récents répondent à la question qu'on se pose ; le reste se déplie. */}
      <SectionTitle>Historique</SectionTitle>
      {visibleMovements.map((movement) => (
        <View
          key={movement.id}
          style={styles.movement}
          accessible
          accessibilityLabel={describeMovement(movement)}
        >
          <View style={styles.flex}>
            <Text style={text.subheading}>{movement.typeLabel}</Text>
            {movement.reason ? (
              <Text style={[text.small, styles.movementReason]}>{movement.reason}</Text>
            ) : null}
            <Text style={[text.data, styles.movementDate]}>
              {formatDateTime(movement.createdAt)}
              {movement.author ? ` · ${movement.author}` : ''}
            </Text>
            {/* Deux lots débités par la même recette portent le même identifiant :
                c'est ce qui permet de les rapprocher d'une fiche à l'autre. */}
            {movement.operationId ? (
              <Text style={[text.data, styles.movementOperation]}>
                op. {shortOperation(movement.operationId)}
              </Text>
            ) : null}
          </View>
          <View style={styles.movementRight}>
            {/* Le signe suffit à dire le sens : colorer une consommation en rouge
                ferait passer un geste normal pour un incident. */}
            <Text style={styles.movementQuantity}>{formatDelta(movement)}</Text>
            <Text style={[text.data, styles.movementAfter]}>
              reste {formatNumber(movement.remainingAfter)} {movement.unit}
            </Text>
          </View>
        </View>
      ))}

      {movements.length > visibleMovements.length ? (
        <Button
          label={`Voir les ${movements.length - visibleMovements.length} mouvements plus anciens`}
          variant="ghost"
          onPress={() => setFullHistory(true)}
          style={styles.spaced}
        />
      ) : null}
    </ScrollView>
  );
}

/**
 * Un delta nul n'est pas une quantité, c'est un changement d'état.
 *
 * Archiver un lot ou le restaurer ne fait rien sortir du stock : afficher
 * « 0 g » laisserait croire à une opération sur la quantité, et surtout à une
 * perte. Le tiret dit qu'il ne s'est rien passé de ce côté-là ; la ligne de
 * gauche, elle, dit ce qui s'est passé.
 */
function formatDelta(movement: StockMovement): string {
  if (movement.quantity === 0) return '—';

  return `${movement.quantity > 0 ? '+' : '−'}${formatNumber(Math.abs(movement.quantity))} ${movement.unit}`;
}

/** Assez pour rapprocher deux lignes à l'œil, trop court pour être lu comme une donnée. */
function shortOperation(operationId: string): string {
  return operationId.slice(0, 8);
}

/** Une ligne de journal se lit d'un bloc au lecteur d'écran, pas colonne par colonne. */
function describeMovement(movement: StockMovement): string {
  const parts = [movement.typeLabel];

  if (movement.reason) parts.push(movement.reason);
  parts.push(
    movement.quantity === 0
      ? 'aucune quantité modifiée'
      : `${formatNumber(movement.quantity)} ${movement.unit}`,
  );
  parts.push(`reste ${formatNumber(movement.remainingAfter)} ${movement.unit}`);
  if (movement.author) parts.push(`par ${movement.author}`);
  parts.push(formatDateTime(movement.createdAt));

  return parts.join(', ');
}

/** Ce que le découpage en exemplaires signifie concrètement, en une phrase. */
function packagingHint(item: StockItem): string {
  if (item.openPackageQuantity === null) {
    return item.packages.length > 1
      ? `${item.packages.length} exemplaires fermés. Prélever une quantité en ouvrira un — un seul.`
      : 'Aucun exemplaire entamé. Prélever une quantité en ouvrira un automatiquement.';
  }

  if (item.sealedPackageCount === 0) {
    return 'C\'est le dernier exemplaire, et il est entamé.';
  }

  return item.sealedPackageCount === 1
    ? 'Un exemplaire est entamé, l\'autre reste fermé. Les recettes puisent d\'abord dans celui qui est ouvert.'
    : `Un exemplaire est entamé, les ${item.sealedPackageCount} autres restent fermés. Les recettes puisent d'abord dans celui qui est ouvert.`;
}

/**
 * L'échéance qui pilote réellement le stock : la plus proche de la date
 * imprimée/estimée et de la durée de conservation après ouverture. Remplace
 * la lecture directe de `expirationDate`, qui ignorait qu'un lot entamé peut
 * se dégrader plus vite que sa date ne le dit.
 */
function effectiveUseByText(item: StockItem): string {
  if (item.effectiveUseBy === null) {
    return item.isOpened && item.afterOpeningDurationKnown === false
      ? 'Entamé — durée de conservation après ouverture inconnue'
      : 'Aucune date limite renseignée';
  }

  const date = formatDisplayDate(item.effectiveUseBy);

  switch (item.effectiveUseByBasis) {
    case 'frozen':
      return [
        // The location is already stated above: only a known freezing date adds something.
        null !== item.frozenAt ? `Congelé le ${formatDisplayDate(item.frozenAt.slice(0, 10))}` : null,
        `Qualité optimale jusqu'au ${date}`,
        printedDateInTheFreezer(item),
      ]
        .filter(Boolean)
        .join(' · ');
    case 'thawed':
      return `Décongelé : à consommer avant le ${date}`;
    case 'after_opening':
      return `Entamé : à utiliser avant le ${date}`;
    case 'estimated':
      return `Fraîcheur estimée jusqu'au ${date} — à vérifier`;
    default:
      return `À consommer avant le ${date}`;
  }
}

/**
 * The printed date is kept in the freezer, and still shown: it just stops
 * being a deadline there. Said plainly when it has passed.
 */
function printedDateInTheFreezer(item: StockItem): string | null {
  if (null === item.expirationDate) return null;

  const printed = formatDisplayDate(item.expirationDate);

  return null !== item.daysUntilExpiration && item.daysUntilExpiration < 0
    ? `date imprimée ${printed}, dépassée — sans risque au congélateur`
    : `date imprimée ${printed}`;
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

const styles = StyleSheet.create({
  container: { padding: spacing.xl, paddingBottom: spacing.xxl * 2 },
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  brand: { marginTop: 2 },

  gauges: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg, marginTop: spacing.lg },
  gauge: { flex: 1 },
  gaugeRule: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  gaugeValue: { fontFamily: font.monoSemiBold, fontSize: 24, lineHeight: 30, letterSpacing: -0.8, color: colors.ink },
  gaugeCaption: { marginTop: spacing.xs },

  facts: { marginTop: spacing.md },
  note: { marginTop: spacing.md, fontStyle: 'italic' },
  help: { marginBottom: spacing.md },
  editLabel: { marginTop: spacing.md, marginBottom: spacing.sm },

  unitStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginBottom: spacing.md,
  },
  unitButton: {
    minWidth: 56,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSunk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unitButtonPressed: { backgroundColor: colors.border },
  unitGlyph: { fontFamily: font.monoMedium, fontSize: 14, color: colors.ink },
  unitValue: { fontFamily: font.monoMedium, fontSize: 15, color: colors.ink },

  amountRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  amountInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    ...text.body,
  },
  actionGrid: { marginTop: spacing.sm, gap: spacing.sm },
  addDateTrigger: { marginTop: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  spaced: { marginTop: spacing.sm },

  packages: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  package: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minWidth: 96,
  },
  packageOpened: { borderColor: thermal.soon.line, backgroundColor: thermal.soon.wash },
  packageStateOpened: { color: thermal.soon.line },
  packageQuantity: { fontFamily: font.monoMedium, fontSize: 14, color: colors.ink, marginTop: 4 },

  sibling: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  siblingPressed: { backgroundColor: colors.surfaceSunk },
  siblingQuantity: { fontFamily: font.monoMedium, fontSize: 14, color: colors.ink },
  siblingMeta: { marginTop: 2 },

  pendingUnit: {
    backgroundColor: colors.surfaceSunk,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  pendingRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },

  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  dateButton: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    minHeight: 48,
  },
  dateButtonPressed: { backgroundColor: colors.surfaceSunk },
  clearText: { ...text.small, color: thermal.critical.line, fontFamily: font.sansMedium },

  movement: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.md,
  },
  movementReason: { marginTop: 1 },
  movementDate: { marginTop: 4 },
  movementOperation: { marginTop: 2 },
  movementRight: { alignItems: 'flex-end' },
  movementQuantity: { fontFamily: font.monoSemiBold, fontSize: 13, color: colors.ink },
  movementAfter: { marginTop: 4 },
});
