import DateTimePicker from '@react-native-community/datetimepicker';
import React, { useState } from 'react';

import { Choices } from './controls';

const OTHER = 'other';
const DAYS_IN_VIEW = 5;

function iso(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function inDays(count: number): Date {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + count);
  return date;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The next days by their name, and the calendar for anything further. `value` is « 2026-12-23 ». */
export function DayChoices({
  value,
  onChange,
  onGround = false,
}: {
  value: string | null;
  onChange: (value: string) => void;
  onGround?: boolean;
}) {
  const [picking, setPicking] = useState(false);

  const days = Array.from({ length: DAYS_IN_VIEW }, (_, count) => {
    const date = inDays(count);
    const label = 0 === count ? "Aujourd'hui" : 1 === count ? 'Demain' : capital(date.toLocaleDateString('fr-FR', { weekday: 'long' }));
    return { value: iso(date), label };
  });
  const further = null !== value && !days.some((day) => day.value === value);
  const [year, month, day] = further ? value.split('-').map(Number) : [];
  const chosen = further ? new Date(year, month - 1, day, 12) : null;

  return (
    <>
      <Choices
        onGround={onGround}
        options={[
          ...days,
          { value: OTHER, label: chosen ? capital(chosen.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })) : 'Autre date' },
        ]}
        selected={null === value ? [] : [further ? OTHER : value]}
        onPress={(picked) => (OTHER === picked ? setPicking(true) : onChange(picked))}
      />
      {picking ? (
        <DateTimePicker
          value={chosen ?? inDays(DAYS_IN_VIEW)}
          minimumDate={inDays(0)}
          mode="date"
          onChange={(event, selected) => {
            setPicking(false);
            if ('set' === event.type && selected) onChange(iso(selected));
          }}
        />
      ) : null}
    </>
  );
}
