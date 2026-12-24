/**
 * The stove. The recipe page is there to decide; here one makes, the phone lying
 * half a metre away, hands busy, often dirty. So one thing at a time, big, with the
 * timers above and the answer always at the same place, whatever the text is long.
 *
 * It is a route (`/cooking/[sessionId]`), not a window over the recipe: the
 * notification of a timer must be able to open it from a killed application.
 */

import { useKeepAwake } from 'expo-keep-awake';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { saveSession, type CookingSession } from '../cooking/cookingSessions';
import { toggleStep } from '../cooking/cookingProgress';
import { Button, Pair, TextLink } from '../design/controls';
import { plateFor } from '../design/dishes';
import { Notice, TopBar } from '../design/layout';
import { Plate } from '../design/Plate';
import { corner, grounds, gutter, palette, space, type, type Ground } from '../design/tokens';
import * as haptics from '../haptics';
import { spiceLinesForStep, spiceDoseText } from '../spices/spiceDisplay';
import { applyTimerDone, clockLabel, fitText, recordStart, TIMELINE_REFRESH_MS } from '../timeline/progress';
import { ownTimers, stove, withPrerequisites, type Focus } from '../timeline/stove';
import { TimerRows } from '../timers/TimerRows';
import { useTimers } from '../timers/TimerProvider';
import type { Timer } from '../timers/timerRules';
import { stepTimer } from '../timers/timerTray';
import { CookDials } from './CookDials';
import { CookSteps } from './CookSteps';
import { IngredientsDialog } from './IngredientsDialog';
import { MealEnd } from './MealEnd';
import { readSteps, stepText } from './recipeSteps';

/** L'adresse d'une session de cuisine ; `?end=1` va droit à la fin du repas. */
export type CookRoute = `/cooking/${string}`;

/** Past this, a step gives up size: read from afar, but never cut without a sign. */
const LONG_STEP = 100;

function stepType(length: number) {
  if (length > 2 * LONG_STEP) return type.section;
  return length > LONG_STEP ? type.dialog : type.step;
}

export function CookMode({ session: initial, atTable = false }: { session: CookingSession; atTable?: boolean }) {
  useKeepAwake();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { timers, notice, problem, start, extend, stop, watch } = useTimers();

  const [session, setSession] = useState(initial);
  const [place, setPlace] = useState<'stove' | 'steps' | 'table'>(atTable ? 'table' : 'stove');
  const [showIngredients, setShowIngredients] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const latest = useRef(initial);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  /** A timer ticks its step once: « encore une minute » must be able to undo it. */
  const heard = useRef(new Set<string>());

  const recipe = session.recipe;
  const read = useMemo(() => readSteps(recipe), [recipe]);
  const steps = read.steps;
  const own = useMemo(() => ownTimers(timers, session), [timers, session]);
  const others = useMemo(() => timers.filter((timer) => timer.sessionId !== session.id), [timers, session.id]);
  const { focus: due, timeline, endAt } = useMemo(() => stove({ read, session, timers, now }), [read, session, timers, now]);
  /** A step asked for before its time: shown like any other, with its own answer. */
  const [ahead, setAhead] = useState<number | null>(null);
  const focus: Focus =
    'wait' === due.kind && null !== ahead && due.ready === ahead ? { kind: 'step', index: ahead, lead: 'Pendant ce temps', also: null } : due;

  const commit = useCallback((next: CookingSession) => {
    latest.current = next;
    setSession(next);
    setNow(Date.now());
    // Les enregistrements se suivent dans l'ordre des appuis : le dernier écrit est le dernier appui.
    saving.current = saving.current
      .then(() => saveSession(next))
      .then(() => setSaveError(false))
      .catch(() => setSaveError(true));
  }, []);

  // A timer of this dish rings on the plate itself: no banner over it.
  useFocusEffect(
    useCallback(() => {
      watch(session.id);
      return () => watch(null);
    }, [watch, session.id]),
  );

  useEffect(() => {
    let next = latest.current;
    for (const timer of ownTimers(timers, next)) {
      if ('done' !== timer.state || heard.current.has(timer.id)) continue;
      heard.current.add(timer.id);
      next = applyTimerDone(next, timer);
    }
    if (next !== latest.current) commit(next);
    else setNow(Date.now());
  }, [timers, commit]);

  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), TIMELINE_REFRESH_MS);
    return () => clearInterval(handle);
  }, []);

  // One step leads to the next: nobody has to say « je commence ». Only what cooks
  // alone waits for its own gesture, and the very first step for a first answer.
  const current = 'step' === focus.kind ? focus.index : null;
  const begun = session.stepsDone.length > 0 || Object.keys(session.stepStartedAt).length > 0;
  useEffect(() => {
    if (null === current || !begun || 'passive' === steps[current].attention) return;
    const next = recordStart(latest.current, current, Date.now());
    if (next !== latest.current) commit(next);
  }, [current, begun, steps, commit]);

  function finish(index: number) {
    haptics.tap();
    const done = withPrerequisites(read, index, latest.current.stepsDone);
    own.filter(({ stepIndex }) => done.includes(stepIndex)).forEach(({ id }) => void stop(id));
    commit({ ...latest.current, stepsDone: done });
  }

  function launch(index: number, rung?: Timer) {
    const timed = stepTimer(steps[index]);
    if (null === timed) return;
    haptics.tap();
    if (undefined !== rung) void stop(rung.id);
    commit(recordStart(latest.current, index, Date.now()));
    void start({
      sessionId: session.id,
      stepIndex: index,
      stepText: steps[index].text,
      recipeName: recipe.recipeName,
      durationMs: timed.durationMs,
    });
  }

  function oneMoreMinute(timer: Timer) {
    haptics.tap();
    heard.current.delete(timer.id);
    commit({ ...latest.current, stepsDone: latest.current.stepsDone.filter((index) => index !== timer.stepIndex) });
    void extend(timer.id);
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  if ('table' === place || undefined !== session.eatenAt || ('stove' === place && 'over' === focus.kind)) {
    return (
      <MealEnd
        session={session}
        onChange={commit}
        onSteps={steps.length > 0 ? () => setPlace('steps') : null}
        onAgain={() => setPlace('stove')}
        onClose={close}
      />
    );
  }

  const ingredients = <IngredientsDialog recipe={recipe} visible={showIngredients} onDismiss={() => setShowIngredients(false)} />;
  const ground: Ground = 'rung' === focus.kind ? 'yellow' : (session.meal?.ground ?? 'coral');

  if ('steps' === place) {
    return (
      <>
        <CookSteps
          recipe={recipe}
          read={read}
          ground={ground}
          timeline={timeline}
          endAt={endAt}
          now={now}
          current={current}
          done={session.stepsDone}
          timers={own}
          notice={notice}
          onToggle={(index) => {
            haptics.tap();
            commit(toggleStep(latest.current, index));
          }}
          onLaunch={(index) => launch(index)}
          onIngredients={() => setShowIngredients(true)}
          onClose={() => setPlace('stove')}
        />
        {ingredients}
      </>
    );
  }

  const shown = 'step' === focus.kind || 'rung' === focus.kind ? focus.index : null;
  const also = 'step' === focus.kind ? focus.also : null;
  const rung = 'rung' === focus.kind ? focus.timer : undefined;
  const step = null === shown ? null : steps[shown];
  const timed = null === step || own.some(({ stepIndex }) => stepIndex === shown) ? null : stepTimer(step);
  const alone = 'passive' === step?.attention && null !== timed;

  const title =
    null !== step
      ? stepText(step.text)
      : undefined !== rung
        ? `${rung.label} : c'est prêt.`
        : 'Mettez la table, le reste cuit tout seul.';
  // An answer more under the text takes the room of two lines.
  const length = title.length + (undefined !== rung ? 30 : 0);
  const room = height - insets.top - insets.bottom;
  const plate = Math.min(274, room * (length > LONG_STEP ? 0.25 : 0.34));

  return (
    <View style={[styles.page, { backgroundColor: grounds[ground].base }]}>
      <View style={[styles.zone, { paddingTop: insets.top + space.md }]}>
        <TopBar picto="close" onPress={close}>
          <Text style={[type.label, styles.ink]}>À table vers {clockLabel(endAt)}</Text>
        </TopBar>
        {own.length > 0 ? (
          <CookDials timers={own} ground={ground} size={plate} rung={rung} />
        ) : (
          <Plate ground={ground} size={plate} {...plateFor(recipe)} style={styles.plate} />
        )}
      </View>

      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.text}>
          {'step' === focus.kind ? <Text style={[type.label, styles.muted]}>{focus.lead}</Text> : null}
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[stepType(length), styles.ink]}>
            {title}
          </Text>
          {null !== shown
            ? spiceLinesForStep(recipe, shown).map((line, position) => (
                <Text key={`spice-${position}`} style={[type.body, styles.ink]}>
                  {[spiceDoseText(line), line.how].filter(Boolean).join('. ')}
                </Text>
              ))
            : null}
          {null !== timed?.rangeNote && undefined !== timed?.rangeNote ? (
            <Text style={[type.body, styles.muted]}>La recette dit {timed.rangeNote}.</Text>
          ) : null}
          {'wait' === focus.kind && null !== focus.next ? (
            <Text style={[type.body, styles.ink]}>
              Ensuite, vers {clockLabel(focus.next.at)} : {fitText(steps[focus.next.index].text)}
            </Text>
          ) : null}
          {saveError ? <Notice>{"Les étapes faites n'ont pas pu être enregistrées sur le téléphone."}</Notice> : null}
          {null !== problem ? <Notice>{problem}</Notice> : null}
          {null !== also ? (
            <View style={styles.also}>
              <Text style={[type.row, styles.ink]}>{stepText(steps[also].text)}</Text>
              <Button label={`Lancer ${stepTimer(steps[also])?.label}`} kind="white" onPress={() => launch(also)} />
            </View>
          ) : null}
          <TimerRows timers={others} />
        </ScrollView>

        {null !== shown ? (
          <View style={styles.answers}>
            {alone ? (
              <>
                <Button label={`Lancer ${timed?.label}`} onPress={() => launch(shown, rung)} style={styles.wide} />
                <Button label="C'est fait" kind="quiet" onPress={() => finish(shown)} />
              </>
            ) : (
              <>
                <Button label="C'est fait" onPress={() => finish(shown)} style={styles.wide} />
                {null !== timed ? (
                  <Button label={`Lancer ${timed.label}`} kind="quiet" onPress={() => launch(shown, rung)} />
                ) : null}
              </>
            )}
          </View>
        ) : undefined !== rung ? (
          <Button label="C'est vu" onPress={() => void stop(rung.id)} />
        ) : 'wait' === focus.kind ? (
          <Pair>
            {null !== focus.ready ? (
              <Button label="Je m'avance" kind="quiet" hint="Voir l'étape suivante sans attendre" onPress={() => setAhead(focus.ready)} />
            ) : null}
            <Button label="C'est déjà cuit" kind="quiet" onPress={() => finish(focus.cooking)} />
          </Pair>
        ) : null}
        {undefined !== rung ? <Button label="Encore 1 minute" kind="quiet" onPress={() => oneMoreMinute(rung)} /> : null}

        <View style={styles.foot}>
          <Text style={[type.label, styles.ink]}>
            {0 === session.stepsDone.length
              ? `${steps.length} étapes`
              : `${session.stepsDone.length} ${session.stepsDone.length > 1 ? 'étapes faites' : 'étape faite'} sur ${steps.length}`}
          </Text>
          <TextLink label="Tout voir" onPress={() => setPlace('steps')} />
        </View>
      </View>
      {ingredients}
    </View>
  );
}

const styles = StyleSheet.create({
  ink: { color: palette.ink },
  muted: { color: palette.muted },
  page: { flex: 1 },
  zone: { paddingHorizontal: gutter, paddingBottom: space.xl, gap: space.md },
  plate: { alignSelf: 'center' },
  sheet: {
    flex: 1,
    gap: space.md,
    paddingHorizontal: gutter,
    paddingTop: space.xl,
    borderTopLeftRadius: corner.sheet,
    borderTopRightRadius: corner.sheet,
    backgroundColor: palette.white,
  },
  scroll: { flex: 1 },
  text: { gap: space.sm, paddingBottom: space.md },
  also: { gap: space.sm, marginTop: space.sm, padding: space.lg, borderRadius: corner.card, backgroundColor: palette.mist },
  answers: { flexDirection: 'row', gap: 10 },
  wide: { flex: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
