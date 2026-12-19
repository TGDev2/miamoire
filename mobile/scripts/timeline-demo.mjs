/**
 * Démonstration de la frise : charge la recette réaliste du poulet rôti, imprime la frise
 * calculée par planTimeline, puis la même quand une étape active a 10 minutes de retard.
 *
 * Lancer : `npm run timeline:demo` dans `mobile/` (ou `npm run timeline:demo --prefix mobile`).
 * Si BACKLOG_AUTOPILOT_PROOF_DIR est défini, la sortie y est aussi écrite (frise-avant-apres-retard.txt).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readSteps } from '../src/recipes/recipeSteps.ts';
import { planTimeline } from '../src/timeline/schedule.ts';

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

const output = `${lines.join('\n')}\n`;
process.stdout.write(output);

const proofDir = process.env.BACKLOG_AUTOPILOT_PROOF_DIR;
if (proofDir) {
  mkdirSync(proofDir, { recursive: true });
  writeFileSync(join(proofDir, 'frise-avant-apres-retard.txt'), output, 'utf8');
}
