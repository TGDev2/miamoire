import DateTimePicker from '@react-native-community/datetimepicker';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Choices, Counter, TextLink } from '../design/controls';
import { palette, space, type } from '../design/tokens';
import { isoDay } from '../dinner/tonight';
import { NEAR_DATES, dateSentence, inDays, type DateAnswer, type DatedPacks } from './dates';

const OTHER = 'other';
const ESTIMATE = 'estimate';
const NONE = 'none';

/** « À manger avant »: what the date is, then the quick ways to change it. */
export function DateChoice({
  value,
  estimate,
  explanation,
  onChange,
}: {
  value: DateAnswer;
  /** What the server would put without a written date. */
  estimate: string | null;
  explanation?: string | null;
  onChange: (value: DateAnswer) => void;
}) {
  const [picking, setPicking] = useState(false);
  const now = new Date();
  const near = NEAR_DATES.find((entry) => inDays(Number(entry.value), now) === value.expirationDate)?.value;
  const selected = value.estimateExpiration ? ESTIMATE : null === value.expirationDate ? NONE : (near ?? OTHER);

  return (
    <View style={styles.block}>
      <Text style={[type.row, styles.ink]}>{dateSentence(value, estimate, now)}</Text>
      {value.estimateExpiration && explanation ? <Text style={[type.small, styles.muted]}>{explanation}</Text> : null}
      <Choices
        options={[
          ...NEAR_DATES,
          { value: OTHER, label: 'Date écrite' },
          { value: ESTIMATE, label: 'Estimez' },
          { value: NONE, label: 'Aucune' },
        ]}
        selected={[selected]}
        onPress={(choice) => {
          if (OTHER === choice) setPicking(true);
          else if (ESTIMATE === choice) onChange({ expirationDate: null, estimateExpiration: true });
          else if (NONE === choice) onChange({ expirationDate: null, estimateExpiration: false });
          else onChange({ expirationDate: inDays(Number(choice), now), estimateExpiration: false });
        }}
      />
      {picking ? (
        <DateTimePicker
          value={new Date(`${value.expirationDate ?? estimate ?? inDays(7, now)}T12:00:00`)}
          mode="date"
          onChange={(event, date) => {
            setPicking(false);
            if ('set' === event.type && date) onChange({ expirationDate: isoDay(date), estimateExpiration: false });
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * Three yogurts for the 27th and two for the 3rd: one purchase, two dates. Merged,
 * the closest date would lie, and with it what is to be eaten first.
 */
export function DateBatches({
  batches,
  unit,
  estimate,
  onChange,
  onMerge,
}: {
  batches: DatedPacks[];
  /** What the count says: « avec cette date ». */
  unit: string;
  estimate: string | null;
  onChange: (batches: DatedPacks[]) => void;
  onMerge: () => void;
}) {
  const patch = (id: number, part: Partial<DatedPacks>) => onChange(batches.map((batch) => (batch.id === id ? { ...batch, ...part } : batch)));

  return (
    <View style={styles.batches}>
      {batches.map((batch, position) => (
        <View key={batch.id} style={styles.block}>
          <Counter
            value={Math.max(1, Math.round(Number(batch.numberOfPackages.replace(',', '.')) || 1))}
            unit={unit}
            onChange={(count) => patch(batch.id, { numberOfPackages: String(count) })}
          />
          <DateChoice value={batch} estimate={estimate} onChange={(answer) => patch(batch.id, answer)} />
          {batches.length > 1 ? (
            <TextLink label={`Retirer la date ${position + 1}`} onPress={() => onChange(batches.filter(({ id }) => id !== batch.id))} style={styles.start} />
          ) : null}
        </View>
      ))}
      <Button
        label="Ajouter une autre date"
        kind="quiet"
        onPress={() =>
          onChange([
            ...batches,
            { id: Math.max(0, ...batches.map(({ id }) => id)) + 1, numberOfPackages: '1', expirationDate: null, estimateExpiration: true },
          ])
        }
      />
      <TextLink label="Ils ont tous la même date" onPress={onMerge} style={styles.start} />
    </View>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  block: { gap: space.sm },
  batches: { gap: space.lg },
  start: { alignSelf: 'flex-start' },
});
