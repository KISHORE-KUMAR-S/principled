import { parseArgs } from "node:util";
import {
  type Review,
  type Reviewer,
  claude,
  principled,
  principledAi,
  published,
} from "./reviewers.ts";
import { type Sample, samples } from "./samples.ts";

type Answer = { sample: Sample } & Review;
type Result = Answer | { sample: Sample; error: string };

const { values: o } = parseArgs({
  options: {
    split: { type: "string", default: "held-out" },
    reviewer: { type: "string", default: "principled,principled-ai,claude" },
    model: { type: "string", default: "claude-opus-5-6" },
    effort: { type: "string", default: "medium" },
    runs: { type: "string", default: "1" },
    parallel: { type: "string", default: "6" },
    cases: { type: "boolean", default: false },
  },
});

const chosen = samples.filter((s) => s.split === o.split);
if (!chosen.length) throw new Error("--split must be tune or held-out");
const asking = { runs: Number(o.runs), parallel: Number(o.parallel) };

/** `principled`, `principled@0.1.0`, `principled-ai`, `claude` (see --model) or a model such as `claude-haiku-5-5`. */
async function reviewerOf(name: string): Promise<{
  review: Reviewer;
  runs: number;
  parallel: number;
}> {
  const once = { runs: 1, parallel: 1 };
  if (name === "principled") return { review: principled, ...once };
  if (name.startsWith("principled@"))
    return { review: await published(name.split("@")[1]), ...once };
  if (name === "principled-ai") return { review: principledAi(o), ...asking };
  if (name === "claude") return { review: claude(o), ...asking };
  if (name.startsWith("claude-"))
    return { review: claude({ model: name, effort: o.effort }), ...asking };
  throw new Error(`Unknown reviewer "${name}"`);
}

const bad = chosen.filter((s) => s.principles.length);
console.log(
  `${o.split}: ${bad.length} samples with a problem, ${chosen.length - bad.length} clean\n`,
);
const rows: Record<string, object> = {};
for (const name of o.reviewer.split(",")) {
  const { review, runs, parallel } = await reviewerOf(name);
  const results = await runAll(
    Array.from({ length: runs }, () => chosen).flat(),
    review,
    parallel,
  );
  rows[name === "claude" ? `${o.model} (${o.effort})` : name] = score(results);
  if (o.cases)
    for (const r of results)
      if ("error" in r || !isRight(r))
        console.log(
          `${name.padEnd(11)} ${r.sample.id.padEnd(20)} expected ${r.sample.principles.join("/") || "clean"}, got ${"error" in r ? r.error : r.found.join(", ") || "nothing"}`,
        );
}
console.table(rows);

async function runAll(list: Sample[], review: Reviewer, parallel: number) {
  const results: Result[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (next < list.length) {
        const sample = list[next++];
        try {
          results.push({ sample, ...(await review(sample)) });
        } catch (e) {
          results.push({ sample, error: (e as Error).message });
        }
      }
    }),
  );
  return results;
}

function isRight({ sample, found }: Answer) {
  return sample.principles.length
    ? found.some((p) => sample.principles.some((s) => s === p))
    : found.length === 0;
}

/** Failed calls are reported, not counted as wrong answers. */
function score(results: Result[]) {
  const done = results.filter((r): r is Answer => !("error" in r));
  const problems = done.filter((r) => r.sample.principles.length);
  const clean = done.filter((r) => !r.sample.principles.length);
  const of = (list: Answer[], total: Answer[]) =>
    `${list.length}/${total.length} (${Math.round((100 * list.length) / total.length)}%)`;
  const mean = (key: "ms" | "usd") =>
    done.reduce((sum, r) => sum + r[key], 0) / done.length;
  return {
    "problems found": of(problems.filter(isRight), problems),
    "false alarms": of(
      clean.filter((r) => !isRight(r)),
      clean,
    ),
    "overall right": of(done.filter(isRight), done),
    "time per sample": `${(mean("ms") / 1000).toFixed(1)} s`,
    "cost per 100": `$${(mean("usd") * 100).toFixed(2)}`,
    "failed calls": results.length - done.length,
  };
}
