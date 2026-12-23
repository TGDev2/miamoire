import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '../api/client';
import type { DinnerResponse } from '../api/types';
import { readPreferences } from '../recipes/preferences';
import { useSession } from '../session/SessionContext';
import { isoDay } from './tonight';

/** Another phone is waiting for the model: how often to ask whether it is done. */
const POLL_MS = 5000;

interface DinnerState {
  /** `null` before the first answer. */
  dinner: DinnerResponse | null;
  /** This phone launched the search and waits for it. */
  searching: boolean;
  /** Seconds since the search was first seen, here or on another phone. */
  elapsed: number;
  /** Someone gave up looking today: nothing starts again on its own. */
  declined: boolean;
  /** The search of the day has started on its own from this phone: the next ones are asked for. */
  tried: boolean;
  /** Someone asked for an idea here: a failure is an answer. Otherwise it is kept quiet. */
  asked: boolean;
  refresh: () => Promise<void>;
  prepare: (how?: { alone: boolean }) => Promise<void>;
  decline: () => void;
}

const DinnerContext = createContext<DinnerState | null>(null);

/**
 * Tonight's dinner, above the screens: the search takes most of a minute and
 * must survive a change of tab. The server keeps the result for the household,
 * so nothing is stored on the phone.
 */
export function DinnerProvider({ children }: { children: React.ReactNode }) {
  const { household } = useSession();
  const householdId = household?.id ?? null;
  const members = household?.members.length ?? 0;

  const [dinner, setDinner] = useState<DinnerResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [declinedOn, setDeclinedOn] = useState<string | null>(null);
  const [triedOn, setTriedOn] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const controller = useRef<AbortController | null>(null);

  // Another household, another table.
  useEffect(() => {
    setDinner(null);
    setSearching(false);
    setDeclinedOn(null);
    setTriedOn(null);
    setAsked(false);

    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [householdId]);

  const refresh = useCallback(async () => {
    if (null !== controller.current) return;
    const fresh = await api.dinner();
    // A search launched meanwhile knows better.
    if (null === controller.current) setDinner(fresh);
  }, []);

  const prepare = useCallback(async ({ alone } = { alone: false }) => {
    if (null !== controller.current) return;
    if (alone) setTriedOn(isoDay(new Date()));
    setAsked(!alone);
    const own = new AbortController();
    controller.current = own;
    setDeclinedOn(null);
    setElapsed(0);
    setSearching(true);

    try {
      const reference = await api.reference();
      const values = (options: Array<{ value: string }>) => options.map(({ value }) => value);
      const settings = await readPreferences(members, {
        mealTypes: values(reference.mealTypes),
        mealTemperatures: values(reference.mealTemperatures),
        equipment: values(reference.equipment),
        foodGroups: values(reference.foodGroups),
      });
      const prepared = await api.prepareDinner(
        {
          people: settings.people,
          mealType: 'dinner',
          mealTemperature: settings.mealTemperature,
          maxMinutes: settings.maxMinutes,
          equipment: settings.equipment,
          exclusions: [],
          allowExtraIngredients: settings.allowExtra,
          priorities: [],
          foodGroups: settings.foodGroups,
        },
        own.signal,
      );
      if (!own.signal.aborted) setDinner(prepared);
    } catch {
      if (own.signal.aborted) return;

      // The server knows best: it may have gone on after the connection dropped,
      // and it keeps the reason only when it is worth reading at the table.
      const known = await api.dinner().catch(() => null);
      if (own.signal.aborted) return;
      setDinner(
        null !== known && 'none' !== known.state
          ? known
          : { state: 'failed', id: null, ideas: [], failure: null, cookedName: null },
      );
    } finally {
      if (controller.current === own) {
        controller.current = null;
        setSearching(false);
      }
    }
  }, [members]);

  const decline = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setSearching(false);
    setDeclinedOn(isoDay(new Date()));
    setDinner((current) => (null !== current && 'preparing' === current.state ? { ...current, state: 'none' } : current));
  }, []);

  const elsewhere = !searching && 'preparing' === dinner?.state;

  useEffect(() => {
    if (!elsewhere) return;
    setElapsed(0);
    const poll = setInterval(() => void refresh().catch(() => undefined), POLL_MS);
    return () => clearInterval(poll);
  }, [elsewhere, refresh]);

  const waiting = searching || elsewhere;

  useEffect(() => {
    if (!waiting) return;
    const tick = setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => clearInterval(tick);
  }, [waiting]);

  const declined = declinedOn === isoDay(new Date());
  const tried = triedOn === isoDay(new Date());

  const value = useMemo(
    () => ({ dinner, searching, elapsed, declined, tried, asked, refresh, prepare, decline }),
    [dinner, searching, elapsed, declined, tried, asked, refresh, prepare, decline],
  );

  return <DinnerContext.Provider value={value}>{children}</DinnerContext.Provider>;
}

export function useDinner(): DinnerState {
  const context = useContext(DinnerContext);
  if (!context) throw new Error('useDinner needs a DinnerProvider above it.');
  return context;
}
