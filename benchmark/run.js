import { parseArgs } from 'node:util';
import { claude, pillarlint } from './reviewers.js';
import { samples } from './samples.js';

const { values: o } = parseArgs({
  options: {
    split: { type: 'string', default: 'held-out' },
    reviewer: { type: 'string', default: 'pillarlint,claude' },
    model: { type: 'string', default: 'claude-opus-5-6' },
    effort: { type: 'string', default: 'medium' },
    runs: { type: 'string', default: '1' },
    parallel: { type: 'string', default: '6' },
    cases: { type: 'boolean', default: false },
  },
});

const chosen = samples.filter((s) => s.split === o.split);
if (!chosen.length) throw new Error('--split must be tune or held-out');
const reviewers = { pillarlint: { review: pillarlint, runs: 1, parallel: 1 }, claude: { review: claude(o), runs: Number(o.runs), parallel: Number(o.parallel) } };

const bad = chosen.filter((s) => s.principles.length);
console.log(`${o.split}: ${bad.length} samples with a problem, ${chosen.length - bad.length} clean\n`);
const rows = {};
for (const name of o.reviewer.split(',')) {
  const { review, runs, parallel } = reviewers[name];
  const results = await runAll(Array.from({ length: runs }, () => chosen).flat(), review, parallel);
  rows[name === 'claude' ? `${o.model} (${o.effort})` : name] = score(results);
  if (o.cases) for (const r of results) if (r.error || !isRight(r)) console.log(`${name.padEnd(11)} ${r.sample.id.padEnd(20)} expected ${r.sample.principles.join('/') || 'clean'}, got ${r.error ?? (r.found.join(', ') || 'nothing')}`);
}
console.table(rows);

async function runAll(list, review, parallel) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (next < list.length) {
      const sample = list[next++];
      try {
        results.push({ sample, ...(await review(sample)) });
      } catch (e) {
        results.push({ sample, error: e.message });
      }
    }
  }));
  return results;
}

function isRight({ sample, found }) {
  return sample.principles.length ? found.some((p) => sample.principles.includes(p)) : found.length === 0;
}

/** Failed calls are reported, not counted as wrong answers. */
function score(results) {
  const done = results.filter((r) => !r.error);
  const problems = done.filter((r) => r.sample.principles.length);
  const clean = done.filter((r) => !r.sample.principles.length);
  const of = (list, total) => `${list.length}/${total.length} (${Math.round((100 * list.length) / total.length)}%)`;
  const mean = (key) => done.reduce((sum, r) => sum + r[key], 0) / done.length;
  return {
    'problems found': of(problems.filter(isRight), problems),
    'false alarms': of(clean.filter((r) => !isRight(r)), clean),
    'overall right': of(done.filter(isRight), done),
    'time per sample': `${(mean('ms') / 1000).toFixed(1)} s`,
    'cost per 100': `$${(mean('usd') * 100).toFixed(2)}`,
    'failed calls': results.length - done.length,
  };
}
