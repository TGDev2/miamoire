import React, { useMemo, useState } from 'react';
import { Modal, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { InventoryIngredient, Priority } from '../api/types';
import { Button, Choices, Field } from '../design/controls';
import { artFor } from '../design/foods';
import { Pictogram } from '../design/icons';
import { BigTitle, Lead, SectionTitle, TopBar } from '../design/layout';
import { FoodDot } from '../design/Plate';
import { corner, grounds, gutter, palette, space, type } from '../design/tokens';
import { datedFoods, whenText } from '../dinner/tonight';
import * as haptics from '../haptics';
import { exactPriority, finishSections, MAX_TO_FINISH, priorityFor, sharesFor, type Share } from './finish';
import { quantityText } from './quantity';

/**
 * « Que faut-il finir ? » Every food of the cupboards, which may be more than a
 * hundred: a list that recycles its rows, and a search.
 */
export function FinishPicker({
  visible,
  ingredients,
  value,
  onChange,
  onClose,
}: {
  visible: boolean;
  ingredients: InventoryIngredient[];
  value: Priority[];
  onChange: (value: Priority[]) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [shares, setShares] = useState<Record<string, Share>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});

  const sections = useMemo(() => finishSections(ingredients, search), [ingredients, search]);
  const dates = useMemo(() => new Map(datedFoods(ingredients, new Date()).map((food) => [food.key, food])), [ingredients]);
  const full = value.length >= MAX_TO_FINISH;

  const replace = (next: Priority) => onChange(value.map((entry) => (entry.key === next.key ? next : entry)));

  function toggle(key: string) {
    haptics.select();
    // A food put back starts again from « peu importe »: yesterday's figure must not return.
    setShares(({ [key]: _share, ...rest }) => rest);
    setTyped(({ [key]: _typed, ...rest }) => rest);
    onChange(value.some((entry) => entry.key === key) ? value.filter((entry) => entry.key !== key) : [...value, { key }]);
  }

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.page} accessibilityViewIsModal>
        <SectionList
          sections={sections}
          keyExtractor={({ key }) => key}
          extraData={[value, shares, typed]}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <View style={styles.header}>
              <View style={[styles.zone, { paddingTop: insets.top + space.md }]}>
                <TopBar picto="close" onPress={onClose} />
                <BigTitle ground="yellow" small>
                  Que faut-il finir ?
                </BigTitle>
                <Lead ground="yellow">Trois aliments au maximum.</Lead>
                <Field label="Chercher un aliment" value={search} onChangeText={setSearch} autoCorrect={false} onGround />
              </View>
              <View style={styles.sheetTop} />
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionTitle}>
              <SectionTitle>{section.title}</SectionTitle>
            </View>
          )}
          renderItem={({ item }) => {
            const chosen = value.some(({ key }) => key === item.key);
            const disabled = full && !chosen;
            const dated = dates.get(item.key);
            const detail = [quantityText(item.quantity, item.unit), dated ? whenText(dated.days, dated.useBy) : null].filter(Boolean).join(', ');
            const share = shares[item.key] ?? 'any';

            return (
              <View style={[styles.item, chosen && styles.itemChosen]}>
                <Pressable
                  onPress={() => toggle(item.key)}
                  disabled={disabled}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`${item.label}, ${detail}`}
                  accessibilityHint={disabled ? 'Trois aliments sont déjà choisis' : undefined}
                  accessibilityState={{ checked: chosen, disabled }}
                  style={[styles.row, disabled && styles.off]}
                >
                  <FoodDot food={artFor(item.label)} fill={chosen ? palette.white : palette.mist} />
                  <View style={styles.text}>
                    <Text style={[type.row, styles.ink]}>{item.label}</Text>
                    <Text style={[type.small, styles.muted]}>{detail}</Text>
                  </View>
                  <View style={[styles.tick, chosen && styles.tickOn]}>
                    {chosen ? <Pictogram name="check" size={20} color={palette.white} weight={3.4} /> : null}
                  </View>
                </Pressable>
                {chosen ? (
                  <View style={styles.shares}>
                    <Choices
                      onGround
                      options={sharesFor(item)}
                      selected={[share]}
                      onPress={(next) => {
                        haptics.select();
                        setShares((current) => ({ ...current, [item.key]: next }));
                        replace('exact' === next ? exactPriority(item, typed[item.key] ?? '') : priorityFor(item, next));
                      }}
                    />
                    {'exact' === share ? (
                      <Field
                        label={'piece' === item.unit ? 'Combien ?' : `Combien, en ${item.unitLabel} ?`}
                        value={typed[item.key] ?? ''}
                        onChangeText={(next) => {
                          setTyped((current) => ({ ...current, [item.key]: next }));
                          replace(exactPriority(item, next));
                        }}
                        keyboardType="decimal-pad"
                        onGround
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={[type.body, styles.none]}>Aucun aliment de ce nom dans vos placards.</Text>}
        />
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          <Button
            label={0 === value.length ? 'Ne rien imposer' : 1 === value.length ? 'Garder celui-là' : 2 === value.length ? 'Garder ces deux-là' : 'Garder ces trois-là'}
            onPress={onClose}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  off: { opacity: 0.4 },

  page: { flex: 1, backgroundColor: palette.white },
  content: { paddingBottom: space.lg },
  header: { backgroundColor: grounds.yellow.base },
  zone: { paddingHorizontal: gutter, gap: space.md },
  /** The rounded top of the white sheet, drawn on the ground: the list goes on in white. */
  sheetTop: {
    height: corner.sheet,
    marginTop: 28,
    backgroundColor: palette.white,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
  },
  sectionTitle: { paddingHorizontal: gutter, paddingTop: space.md, paddingBottom: space.xs },
  item: { marginHorizontal: gutter - space.sm, marginBottom: space.sm, paddingHorizontal: space.sm, borderRadius: 24 },
  itemChosen: { paddingVertical: space.sm, backgroundColor: palette.mist },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1 },
  tick: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.mist },
  tickOn: { backgroundColor: palette.ink },
  shares: { paddingTop: space.sm, paddingBottom: space.sm, gap: space.md },
  none: { paddingHorizontal: gutter, paddingVertical: space.xl, color: palette.ink },
  footer: { paddingHorizontal: gutter, paddingTop: space.md, backgroundColor: palette.white },
});
