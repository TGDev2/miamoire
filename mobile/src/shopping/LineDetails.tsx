import React, { useEffect } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, Text } from 'react-native';

import type { Reference, Unit } from '../api/types';
import { Button, Choices, Counter, Field, TextLink } from '../design/controls';
import { BigTitle, Lead, Notice, Screen, SectionTitle, TopBar } from '../design/layout';
import { palette, type } from '../design/tokens';
import { frenchNumber } from '../recipes/quantity';
import { DateBatches, DateChoice } from '../stock/DateChoice';
import { capital, placeName } from '../stock/stockText';
import { countedAs } from '../stock/unitWords';
import { lineName } from './basketText';
import type { LinePatch } from './QuestionCard';
import type { ShoppingSessionLine } from './ShoppingSessionContext';
import { dateIntentOf, parseCount, parseQuantity, touch } from './triage';

/** One food of the basket, in full. Everything applies as it is changed; « C'est bon » only closes. */
export function LineDetails({
  line,
  reference,
  error,
  onPatch,
  onNameChange,
  onIdentityChange,
  onRemove,
  onIgnore,
  onClose,
}: {
  line: ShoppingSessionLine;
  reference: Reference | null;
  error: string | null;
  onPatch: (patch: LinePatch) => void;
  onNameChange: (name: string) => void;
  onIdentityChange: (patch: LinePatch) => void;
  onRemove: () => void;
  onIgnore: (() => void) | null;
  onClose: () => void;
}) {
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  const resolution = line.resolution ?? null;
  const units = (reference?.units ?? []).filter(({ family }) => null === resolution || family === resolution.unitFamily);
  const cuts = (reference?.productCuts ?? []).filter(({ value }) => (resolution?.plausibleCuts ?? []).includes(value));
  const estimate = resolution?.estimatedExpirationDate ?? null;
  const intent = dateIntentOf(line);
  const each = parseQuantity(line.quantityPerPackage);
  const unusual = null !== line.usualPackageSize && null !== each && Math.abs(each - line.usualPackageSize) > 0.001;
  const answered = (current: ShoppingSessionLine, decision: 'unit_mismatch' | 'fridge_or_freezer') =>
    current.resolution?.decision === decision || true === current.decided;

  const about = [
    line.shoppingListItemId ? 'Il était sur votre liste.' : line.isNew ? 'Nouveau chez vous.' : null,
    line.receipt ? `Sur le ticket : ${line.receipt.rawLabel}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.select({ ios: 'padding', default: undefined })}>
      <Screen
        ground="coral"
        top={
          <TopBar picto="close" onPress={onClose}>
            <TextLink label="Retirer du panier" onPress={onRemove} />
          </TopBar>
        }
        zone={
          <>
            <BigTitle ground="coral" small>
              {'' === line.name.trim() ? "Et ça, c'est quoi ?" : lineName(line)}
            </BigTitle>
            {'' !== about ? <Lead ground="coral">{about}</Lead> : null}
          </>
        }
      >
        {null !== error ? <Notice>{error}</Notice> : null}
        <Field label="Son nom" value={line.name} onChangeText={onNameChange} />

        <SectionTitle>Combien ?</SectionTitle>
        {null === line.batches ? (
          <Counter
            value={line.numberOfPackages}
            unit={line.numberOfPackages > 1 ? 'paquets' : 'paquet'}
            onChange={(count) => onPatch(() => ({ numberOfPackages: count }))}
          />
        ) : null}
        <Field
          label="Dans chaque paquet"
          value={line.quantityPerPackage}
          keyboardType="decimal-pad"
          onChangeText={(value) => onPatch((current) => ({ quantityPerPackage: value, touched: touch(current, 'quantityPerPackage') }))}
          hint={
            unusual
              ? `D'habitude, vous en prenez ${frenchNumber(line.usualPackageSize as number)} ${line.unit}.`
              : null !== line.requestedQuantity
                ? `Vous en aviez demandé ${frenchNumber(line.requestedQuantity)} ${line.requestedUnit ?? line.unit}.`
                : undefined
          }
        />
        <Choices
          options={units.map(countedAs)}
          selected={[line.unit]}
          onPress={(value) =>
            onIdentityChange((current) => ({ unit: value as Unit, touched: touch(current, 'unit'), decided: answered(current, 'unit_mismatch') }))
          }
        />

        <SectionTitle>Rangé où ?</SectionTitle>
        <Choices
          options={(['pantry', 'fridge', 'freezer'] as const).map((value) => ({ value, label: capital(placeName(value)) }))}
          selected={[line.storageLocation]}
          onPress={(value) =>
            onIdentityChange((current) => ({
              storageLocation: value,
              touched: touch(current, 'storageLocation'),
              decided: answered(current, 'fridge_or_freezer'),
            }))
          }
        />

        {cuts.length > 0 ? (
          <>
            <SectionTitle>Sous quelle forme ?</SectionTitle>
            <Choices
              options={cuts}
              selected={null === line.cut ? [] : [line.cut]}
              onPress={(value) => onPatch((current) => ({ cut: value === current.cut ? null : value, touched: touch(current, 'cut') }))}
            />
          </>
        ) : null}

        <SectionTitle>À manger avant</SectionTitle>
        {null === line.batches ? (
          <>
            <DateChoice
              value={intent}
              estimate={estimate}
              explanation={resolution?.expirationExplanation}
              onChange={(answer) => onPatch((current) => ({ ...answer, touched: touch(current, 'expirationDate') }))}
            />
            {line.numberOfPackages > 1 ? (
              <TextLink
                label="Ils n'ont pas tous la même date"
                style={styles.start}
                onPress={() =>
                  onPatch((current) => ({ batches: [{ id: 1, numberOfPackages: String(current.numberOfPackages), ...dateIntentOf(current) }] }))
                }
              />
            ) : null}
          </>
        ) : (
          <DateBatches
            batches={line.batches}
            unit="avec cette date"
            estimate={estimate}
            onChange={(batches) => onPatch(() => ({ batches }))}
            onMerge={() =>
              onPatch((current) => {
                const first = current.batches?.[0] ?? null;
                return {
                  batches: null,
                  numberOfPackages: (current.batches ?? []).reduce((total, batch) => total + parseCount(batch.numberOfPackages), 0) || 1,
                  expirationDate: first?.expirationDate ?? null,
                  estimateExpiration: first?.estimateExpiration ?? true,
                  touched: touch(current, 'expirationDate'),
                };
              })
            }
          />
        )}

        <Text style={[type.small, styles.muted]}>{"Rien n'est encore rangé : vous validerez tout le panier d'un coup."}</Text>
        <Button label="C'est bon" onPress={onClose} />
        {null !== onIgnore ? <Button label="Ce n'est pas de la nourriture" kind="quiet" onPress={onIgnore} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  muted: { color: palette.muted },
  start: { alignSelf: 'flex-start' },
});
