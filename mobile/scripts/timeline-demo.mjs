/**
 * Démonstration de la frise : charge la recette réaliste du poulet rôti, imprime la frise
 * calculée par planTimeline, puis la même quand une étape active a 10 minutes de retard ;
 * ensuite ce que le mode cuisine montre à chaque moment (`stove`), du début à la table.
 *
 * Lancer : `npm run timeline:demo` dans `mobile/` (ou `npm run timeline:demo --prefix mobile`).
 * Si BACKLOG_AUTOPILOT_PROOF_DIR est défini, la sortie y est aussi écrite
 * (frise-avant-apres-retard.txt).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readSteps } from '../src/recipes/recipeSteps.ts';
import { planTimeline } from '../src/timeline/schedule.ts';
import { applyTimerDone, recordStart } from '../src/timeline/progress.ts';
import { stove, withPrerequisites } from '../src/timeline/stove.ts';
import { settleTimers, startTimer } from '../src/timers/timerRules.ts';

const MINUTE = 60_000;
const DELAY_MINUTES = 10;

const recipe = JSON.parse(readFileSync(new URL('../src/timeline/fixtures/poulet-roti.json', import.meta.url), 'utf8'));
const read = readSteps(recipe);
const count = read.steps.length;

/** Heure fixe (19 h 00, heure locale) pour une sortie reproductible. */
const START = new Date(2026, 11, 19, 19, 0).getTime();

const lines = [];
const print = (line = '') => lines.push(line);

function clock(ms) {
  const date = new Date(ms);

  return `${date.getHours()} h ${String(date.getMinutes()).padStart(2, '0')}`;
}

function minutes(ms) {
  return Math.round(ms / MINUTE);
}

function short(text) {
  return text.length > 45 ? `${text.slice(0, 44)}…` : text;
}

const LANES = { cook: 'à faire  ', background: 'en fond  ' };
const STATUSES = { done: 'fait', running: 'en cours', planned: '' };

function printTimeline(timeline) {
  const steps = [...timeline.steps].sort((a, b) => a.start - b.start || a.index - b.index);
  for (const step of steps) {
    const during = timeline.steps.filter(
      (other) =>
        other.lane === 'background' &&
        step.lane === 'cook' &&
        Math.min(step.end, other.end) > Math.max(step.start, other.start),
    );
    const status = STATUSES[step.status] ? ` [${STATUSES[step.status]}]` : '';
    const meanwhile = during.length > 0 ? `   (pendant : ${during.map((other) => short(other.text)).join(' ; ')})` : '';
    print(
      `  ${clock(step.start).padStart(8)} → ${clock(step.end).padStart(8)}  ${LANES[step.lane]}${step.index + 1}. ${step.text}${status}${meanwhile}`,
    );
  }
  print();
  print(`  Fin estimée : ${clock(timeline.endAt)}`);
}

const empty = () => ({ done: Array.from({ length: count }, () => false), startedAt: {}, timers: {} });

print(`Recette : ${recipe.name}`);
print('« à faire » : vous êtes occupé ; « en fond » : cela se fait seul (four, repos…).');
print();
print(`1. Frise au départ, il est ${clock(START)}`);
print();
const before = planTimeline({ steps: read, progress: empty(), now: START });
printTimeline(before);

// Le retard : la première étape active, commencée à l'heure prévue, n'est toujours pas cochée
// 10 minutes après sa fin prévue.
const late = [...before.steps]
  .filter((step) => step.lane === 'cook')
  .sort((a, b) => a.start - b.start || a.index - b.index)[0];
const now = late.end + DELAY_MINUTES * MINUTE;
const progress = empty();
progress.startedAt[late.index] = late.start;

const after = planTimeline({ steps: read, progress, now });

print();
print(`2. Même frise avec ${DELAY_MINUTES} minutes de retard, il est ${clock(now)}`);
print(
  `  L'étape ${late.index + 1} (« ${short(late.text)} ») devait finir à ${clock(late.end)} et n'est pas encore cochée.`,
);
print('  La frise suppose qu\'elle finit dans une minute et décale la suite.');
print();
printTimeline(after);
print(`  Fin repoussée de ${minutes(after.endAt - before.endAt)} minutes (${clock(before.endAt)} → ${clock(after.endAt)}).`);

// ---------------------------------------------------------------------------------------------
// Ce que voit le cuisinier (`stove`), quand il fait chaque étape à l'heure et lance chaque cuisson.

print();
print('3. Ce que voit le cuisinier, une chose à la fois :');
print();

let session = { id: 'demo', stepsDone: [], stepStartedAt: {}, createdAt: START };
let timers = [];
let at = START;
for (let turn = 0; turn < 60; turn++) {
  const { focus, endAt } = stove({ read, session, timers, now: at });
  const says = (text) => print(`  ${clock(at).padStart(8)}  ${text}   (à table vers ${clock(endAt)})`);
  if (focus.kind === 'over') break;

  if (focus.kind === 'rung') {
    says(`ça sonne : ${short(focus.timer.label)}`);
    session = applyTimerDone({ ...session, recipe }, focus.timer);
    timers = timers.filter((timer) => timer !== focus.timer);
  } else if (focus.kind === 'wait') {
    says('mettez la table, le reste cuit tout seul');
    at = Math.min(...timers.map((timer) => timer.endsAt), focus.next?.at ?? Infinity);
  } else {
    const step = read.steps[focus.index];
    says(`${focus.lead.toLowerCase()} : ${focus.index + 1}. ${short(step.text)}`);
    session = recordStart(session, focus.index, at);
    if (step.attention === 'passive') {
      const input = { sessionId: 'demo', stepIndex: focus.index, stepText: step.text, recipeName: recipe.recipeName, durationMs: step.minutes * MINUTE };
      timers = [...timers, startTimer(input, at)];
    } else {
      at += (step.minutes ?? 1) * MINUTE;
      session = { ...session, stepsDone: withPrerequisites(read, focus.index, session.stepsDone) };
    }
  }
  timers = settleTimers(timers, at);
}
print(`  ${clock(at).padStart(8)}  à table !`);

const output = `${lines.join('\n')}\n`;
process.stdout.write(output);

const proofDir = process.env.BACKLOG_AUTOPILOT_PROOF_DIR;
if (proofDir) {
  mkdirSync(proofDir, { recursive: true });
  writeFileSync(join(proofDir, 'frise-avant-apres-retard.txt'), output, 'utf8');
}
