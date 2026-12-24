import React from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';

import type { Reference, Unit } from '../api/types';
import { Button, Choices, Field, Pair, TextLink } from '../design/controls';
import { artFor } from '../design/foods';
import { FoodDot } from '../design/Plate';
import { corner, palette, space, type } from '../design/tokens';
import { typeset } from '../design/typeset';
import { countedAs } from '../stock/unitWords';
import { askOf, lineName, questionOf } from './basketText';
import type { ShoppingSessionLine } from './ShoppingSessionContext';
import { touch } from './triage';

export type LinePatch = (line: ShoppingSessionLine) => Partial<ShoppingSessionLine>;

/** One food of the basket that asks something, and only what it asks. */
export function QuestionCard({
  line,
  reference,
  checking,
  error,
  onPatch,
  onNameChange,
  onIdentityChange,
  onFocusChange,
  onRemove,
  onIgnore,
  onDetails,
}: {
  line: ShoppingSessionLine;
  reference: Reference | null;
  checking: boolean;
  /** Why the server refused it, when it did. */
  error: string | null;
  onPatch: (patch: LinePatch) => void;
  onNameChange: (name: string) => void;
  /** A unit or a place changes what the server fills: it is asked again. */
  onIdentityChange: (patch: LinePatch) => void;
  onFocusChange: (focused: boolean) => void;
  onRemove: () => void;
  /** « Ce n'est pas de la nourriture »: only for a line read off a receipt, and learnt as such. */
  onIgnore: (() => void) | null;
  onDetails: () => void;
}) {
  const ask = askOf(line);
  const focus = { onFocus: () => onFocusChange(true), onBlur: () => onFocusChange(false) };
  const from = line.receipt ? `Sur le ticket : ${line.receipt.rawLabel}` : 'name' === ask && line.barcode ? `Code-barres ${line.barcode}` : null;
  const units = (reference?.units ?? []).filter(({ family }) => !line.resolution || family === line.resolution.unitFamily);
  const typedName = line.touched?.includes('name') ?? false;

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <FoodDot food={'' === line.name.trim() ? 'box' : artFor(lineName(line))} fill={palette.white} size={56} />
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={[type.section, styles.ink]}>
            {typeset(questionOf(line, checking))}
          </Text>
          {from ? (
            <Text numberOfLines={1} style={[type.small, styles.ink]}>
              {from}
            </Text>
          ) : null}
        </View>
      </View>

      {null !== error ? <Text style={[type.label, styles.refused]}>{error}</Text> : null}

      {'name' === ask || typedName ? (
        <Field label="Son nom" value={line.name} onChangeText={onNameChange} onGround {...focus} />
      ) : null}

      {'place' === ask ? (
        <Pair>
          {(['fridge', 'freezer'] as const).map((place) => (
            <Button
              key={place}
              label={'fridge' === place ? 'Frigo' : 'Congélateur'}
              kind="white"
              onPress={() =>
                onIdentityChange((current) => ({ storageLocation: place, touched: touch(current, 'storageLocation'), decided: true }))
              }
            />
          ))}
        </Pair>
      ) : null}

      {'unit' === ask ? (
        <Choices
          onGround
          options={units.map(countedAs)}
          selected={[]}
          onPress={(value) => onIdentityChange((current) => ({ unit: value as Unit, touched: touch(current, 'unit'), decided: true }))}
        />
      ) : null}

      {'quantity' === ask || (null === ask && line.touched?.includes('quantityPerPackage')) ? (
        <Field
          label={'piece' === line.unit ? 'Nombre dans un paquet' : `Dans un paquet, en ${reference?.units.find(({ value }) => value === line.unit)?.label ?? line.unit}`}
          value={line.quantityPerPackage}
          keyboardType="decimal-pad"
          onChangeText={(value) => onPatch((current) => ({ quantityPerPackage: value, touched: touch(current, 'quantityPerPackage') }))}
          onGround
          {...focus}
        />
      ) : null}

      {/* Everything is answered, a field still has the keyboard: the way to say « that is it ». */}
      {null === ask ? <Button label="C'est bon" onPress={() => Keyboard.dismiss()} /> : null}
      {'name' === ask && null !== onIgnore ? <Button label="Ce n'est pas de la nourriture" kind="white" onPress={onIgnore} /> : null}

      <View style={styles.links}>
        <TextLink label="Plus de détails" onPress={onDetails} />
        <TextLink label="Retirer du panier" onPress={onRemove} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ink: { color: palette.ink },
  refused: { color: palette.alertPressed },
  card: { marginHorizontal: -space.sm, padding: 18, gap: space.md, borderRadius: corner.card, backgroundColor: palette.alertWash },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  links: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
});
