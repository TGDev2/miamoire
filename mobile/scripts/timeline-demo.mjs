/**
 * Démonstration de la frise : charge la recette réaliste du poulet rôti, imprime la frise
 * calculée par planTimeline, puis la même quand une étape active a 10 minutes de retard ;
 * ensuite les blocs que voit le cuisinier dans la vue « Frise » (timelineView), avant et après
 * le retard, et ceux de la même recette sans structure.
 *
 * Lancer : `npm run timeline:demo` dans `mobile/` (ou `npm run timeline:demo --prefix mobile`).
 * Si BACKLOG_AUTOPILOT_PROOF_DIR est défini, la sortie y est aussi écrite
 * (frise-avant-apres-retard.txt et frise-blocs-cuisine.txt).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readSteps } from '../src/recipes/recipeSteps.ts';
import { planTimeline } from '../src/timeline/schedule.ts';
import { timelineView } from '../src/timeline/timelineView.ts';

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
// Ce que voit le cuisinier : les blocs de la vue « Frise » du mode cuisine.

function printView(view) {
  if (view.notice) {
    print(`  [!] ${view.notice}`);
    print();
  }
  for (const block of view.blocks) {
    print(`  ┌ ${block.title}`);
    for (const line of block.lines) {
      print(`  │ ${line.index + 1}. ${line.text}${line.remaining ? `  (${line.remaining})` : ''}`);
    }
  }
  if (view.parallel.length > 0) {
    print(`  Possible pendant la cuisson : ${view.parallel.map((step) => `étape ${step.index + 1}`).join(', ')}`);
  }
  print(`  ${view.endLabel}`);
}

const viewAt = (progressValue, at, steps = read) => {
  print(`  — il est ${clock(at)} —`);
  printView(timelineView({ steps, progress: progressValue, now: at }));
  print();
};

/** Le four lancé à l'heure `ovenAt` : toutes les étapes qui le précèdent sont faites, la cuisson tourne. */
const cooking = (ovenAt) => {
  const oven = before.steps.find((step) => step.lane === 'background' && step.end - step.start >= 60 * MINUTE);
  const value = empty();
  for (const step of before.steps) {
    if (step.start < oven.start) value.done[step.index] = true;
  }
  value.startedAt[oven.index] = ovenAt;
  value.timers[oven.index] = { endsAt: ovenAt + (oven.end - oven.start) };

  return value;
};

print();
print('3. Ce que voit le cuisinier (vue « Frise » du mode cuisine), à l\'heure :');
print();
viewAt(empty(), START);
const onTimeStart = empty();
onTimeStart.startedAt[late.index] = late.start;
viewAt(onTimeStart, START + 5 * MINUTE);
const oven = before.steps.find((step) => step.lane === 'background' && step.end - step.start >= 60 * MINUTE);
viewAt(cooking(oven.start), oven.start + 12 * MINUTE);

print(`4. Les mêmes blocs avec ${DELAY_MINUTES} minutes de retard sur l'étape ${late.index + 1} :`);
print();
viewAt(progress, now);
const shift = after.steps.find((step) => step.index === oven.index).start - oven.start;
viewAt(cooking(oven.start + shift), oven.start + shift + 12 * MINUTE);

const plain = readSteps({ steps: recipe.steps });
print('5. La même recette sans stepDetails (recette v1) :');
print();
viewAt({ done: plain.steps.map(() => false) }, START, plain);

const output = `${lines.join('\n')}\n`;
process.stdout.write(output);

const proofDir = process.env.BACKLOG_AUTOPILOT_PROOF_DIR;
if (proofDir) {
  mkdirSync(proofDir, { recursive: true });
  writeFileSync(join(proofDir, 'frise-avant-apres-retard.txt'), output, 'utf8');
  writeFileSync(join(proofDir, 'frise-blocs-cuisine.txt'), output, 'utf8');
}
