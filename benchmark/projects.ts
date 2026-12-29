import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type ts from "typescript";
import { askClaude } from "../src/agents.ts";
import { reviewWithAgent } from "../src/review.ts";
import { openProject } from "../src/engine.ts";
import { lint, loadConfig } from "../src/index.ts";
import { principleOf } from "../src/principles.ts";
import type { Project } from "../src/project.ts";

/**
 * Compares the rules with Claude on real projects, listed in projects.local.json as { "name": "/path" }.
 * There is no right answer for real code, so Claude reviews every file twice and is also compared with itself.
 */
const PROJECTS = new URL("./projects.local.json", import.meta.url);
const ANSWERS = new URL("./answers.local.json", import.meta.url);

/** The principles named in each of the two reviews of a file. */
interface Answer {
  first: string[];
  second: string[];
}

const { values: o } = parseArgs({
  options: {
    files: { type: "string", default: "6" },
    "min-lines": { type: "string", default: "40" },
    /** Sends the files that have no saved answer to Claude. */
    ask: { type: "boolean", default: false },
    model: { type: "string", default: "claude-opus-5-6" },
    effort: { type: "string", default: "medium" },
    cases: { type: "boolean", default: false },
  },
});

const readJson = <T>(url: URL): T | undefined =>
  fs.existsSync(url)
    ? (JSON.parse(fs.readFileSync(url, "utf8")) as T)
    : undefined;
const projects = readJson<Record<string, string>>(PROJECTS);
if (!projects)
  throw new Error(
    'Create benchmark/projects.local.json first: { "my-app": "/path/to/my-app" }',
  );
const saved = readJson<Record<string, Answer>>(ANSWERS) ?? {};
const hash = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

function open(cwd: string, others: string[]) {
  const config = loadConfig(cwd);
  // A project inside this one is measured on its own.
  const nested = others.filter((p) => p.startsWith(cwd + path.sep));
  config.ignore = [...config.ignore, ...nested];
  const start = performance.now();
  const project = openProject(config, cwd);
  const { problems, fileCount } = lint(config, cwd, project);
  const ms = performance.now() - start;
  // Ordering by hash picks the same files every time, without looking at what the rules say about them.
  const order = (f: ts.SourceFile) => hash(project.relative(f.fileName));
  const files = project.files
    .filter((f) => f.getLineStarts().length >= Number(o["min-lines"]))
    .sort((a, b) => order(a).localeCompare(order(b)))
    .slice(0, Number(o.files));
  return { project, files, problems, fileCount, ms };
}

const keyOf = (file: ts.SourceFile) =>
  `${o.model} ${o.effort} ${hash(file.text)}`;

interface Score {
  files: number;
  claude: number;
  rules: number;
  shared: number;
  claudeAgain: number;
  onlyRules: number;
}

const none = (): Score => ({
  files: 0,
  claude: 0,
  rules: 0,
  shared: 0,
  claudeAgain: 0,
  onlyRules: 0,
});
const total = none();
const rows: Record<string, object> = {};
const all = { fileCount: 0, findings: 0, ms: 0, usd: 0, missing: 0 };
// One at a time: the type information of every project together doesn't fit in memory.
for (const [name, cwd] of Object.entries(projects)) {
  const { project, files, problems, fileCount, ms } = open(
    cwd,
    Object.values(projects),
  );
  if (o.ask)
    all.usd += await askAbout(
      project,
      files.filter((f) => !saved[keyOf(f)]),
    );
  all.missing += files.filter((f) => !saved[keyOf(f)]).length;
  all.fileCount += fileCount;
  all.findings += problems.length;
  all.ms += ms;
  const s = none();
  for (const file of files) {
    const answer = saved[keyOf(file)];
    if (!answer) continue;
    const { first, second } = answer;
    const relative = project.relative(file.fileName);
    const rules: string[] = [
      ...new Set(
        problems
          .filter((p) => p.file === relative)
          .map((p) => principleOf(p.rule)),
      ),
    ];
    s.files++;
    s.claude += first.length + second.length;
    s.rules += rules.length;
    s.shared += both(first, rules) + both(second, rules);
    s.claudeAgain += both(first, second);
    s.onlyRules += rules.filter(
      (r) => !first.includes(r) && !second.includes(r),
    ).length;
    if (o.cases)
      console.log(
        `${name}/${relative}\n  Claude: ${first.join(", ") || "-"} | ${second.join(", ") || "-"}\n  rules:  ${rules.join(", ") || "-"}`,
      );
  }
  for (const key of Object.keys(total) as (keyof Score)[]) total[key] += s[key];
  rows[name] = row(fileCount, problems.length, ms, s);
}
rows["all projects"] = row(all.fileCount, all.findings, all.ms, total);
console.table(rows);
if (all.usd)
  console.log(`Asking Claude cost about $${all.usd.toFixed(2)} at API prices`);
if (all.missing)
  console.log(
    `${all.missing} files have no answer from Claude yet. Add --ask to send them (two requests per file)`,
  );

function both(a: string[], b: string[]) {
  return a.filter((x) => b.includes(x)).length;
}

function percent(part: number, whole: number) {
  return whole ? `${Math.round((100 * part) / whole)}%` : "-";
}

function row(fileCount: number, findings: number, ms: number, s: Score) {
  return {
    files: fileCount,
    "rule findings": findings,
    seconds: (ms / 1000).toFixed(1),
    compared: s.files,
    "Claude finds": s.claude / 2,
    "rules find": s.rules,
    "rules match Claude": percent(s.shared, s.claude),
    "Claude matches itself": percent(2 * s.claudeAgain, s.claude),
    "rules only": s.onlyRules,
  };
}

/** Reviews each file twice and saves the answers as they come in. Returns the cost. */
async function askAbout(project: Project, files: ts.SourceFile[]) {
  const ask = askClaude({ model: o.model, effort: o.effort });
  let cost = 0;
  const once = async (file: ts.SourceFile) => {
    const review = await reviewWithAgent(
      project,
      { name: "claude", ask },
      { files: [file] },
    );
    cost += review.usd ?? 0;
    return [
      ...new Set<string>(review.problems.map((p) => principleOf(p.rule))),
    ];
  };
  const queue = [...files];
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        const [first, second] = await Promise.all([once(file), once(file)]);
        saved[keyOf(file)] = { first, second };
        fs.writeFileSync(ANSWERS, JSON.stringify(saved, null, 1) + "\n");
      } catch (e) {
        console.error(`${file.fileName}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return cost;
}
