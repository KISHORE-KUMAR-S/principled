import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { BASELINE_FILE, newProblems, saveBaseline } from "./baseline.ts";
import { CONFIG_FILE, loadConfig, starterConfig } from "./config.ts";
import { AGENT_NAMES, type Ask, findAgent } from "./agents.ts";
import { byPlace, isDisabled, lint, openProject } from "./engine.ts";
import { formatters } from "./formatters.ts";
import { GROUPS, type Group, inGroup } from "./principles.ts";
import type { Project } from "./project.ts";
import { reviewWithAgent } from "./review.ts";
import { rules } from "./rules/index.ts";
import type { Problem } from "./types.ts";

const HELP = `principled [paths...]

  --init               create ${CONFIG_FILE}
  --rules              list the rules
  --skipped            list the generated and copied files that are not checked
  --config <file>      use another config file
  --format <name>      ${Object.keys(formatters).join(", ")} (summary is a short prompt for an AI agent)
  --only <group>       ${Object.keys(GROUPS).join(" or ")}; default both
  --max-warnings <n>   fail when there are more than n warnings
  --ai                 also have an AI agent review each file (sends it your code, uses your plan or credit)
  --agent <name>       for --ai: ${AGENT_NAMES.join(", ")}, or a command that reads a prompt; default claude
  --ai-max-files <n>   refuse to send more files than this; default 20
  --model, --effort    for --ai: passed to the agent; default claude-opus-5-6 and medium for claude
  --save-baseline      accept today's problems; later runs show only new ones

Exit codes: 0 passed, 1 problems found, 2 could not run`;

interface Terminal {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  color?: boolean;
  /** Replaces the call to the AI agent in tests. */
  ask?: Ask;
}

/** Returns the exit code. */
export async function run(argv: string[], terminal: Terminal): Promise<number> {
  const { cwd, out, err } = terminal;
  try {
    const { values, paths } = readArguments(argv);
    if (values.help) return (out(HELP), 0);
    if (values.rules) return (out(listRules()), 0);
    if (values.init) return init(cwd, out);
    return await check(readChoices(values, paths), terminal);
  } catch (e) {
    err(`principled: ${(e as Error).message}`);
    return 2;
  }
}

function readArguments(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      init: { type: "boolean" },
      rules: { type: "boolean" },
      skipped: { type: "boolean" },
      config: { type: "string" },
      format: { type: "string", default: "text" },
      only: { type: "string" },
      "max-warnings": { type: "string" },
      "save-baseline": { type: "boolean" },
      ai: { type: "boolean" },
      "ai-max-files": { type: "string", default: "20" },
      agent: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
    },
  });
  return { values, paths: positionals };
}

type Values = ReturnType<typeof readArguments>["values"];

const isGroup = (name: string): name is Group => Object.hasOwn(GROUPS, name);

/** Turns the flags into choices, and rejects those that make no sense. */
function readChoices(values: Values, paths: string[]) {
  const { format: formatName, only } = values;
  if (!Object.hasOwn(formatters, formatName))
    throw new Error(`Unknown format "${formatName}"`);
  const { "max-warnings": limit = "Infinity" } = values;
  const maxWarnings = Number(limit);
  if (!(maxWarnings >= 0) || !limit.trim())
    throw new Error("--max-warnings needs a number, 0 or higher");
  if (only !== undefined && !isGroup(only))
    throw new Error(
      `--only takes ${Object.keys(GROUPS).join(" or ")}, not "${only}"`,
    );
  const save = values["save-baseline"] ?? false;
  if (save && paths.length)
    throw new Error(
      "--save-baseline covers the whole project, so it takes no paths",
    );
  if (save && only)
    throw new Error(
      "--save-baseline covers every rule, so it can't be used with --only",
    );
  const { agent = "claude", model, effort } = values;
  if (values.agent !== undefined && !values.ai)
    throw new Error("--agent only works together with --ai");
  const ai = values.ai && {
    maxFiles: values["ai-max-files"],
    agent: findAgent(agent, { model, effort }),
  };
  const format = formatters[formatName];
  return {
    config: values.config,
    paths,
    format,
    maxWarnings,
    only,
    save,
    ai,
    listsSkipped: values.skipped ?? false,
  };
}

type Choices = ReturnType<typeof readChoices>;

async function check(choices: Choices, terminal: Terminal): Promise<number> {
  const { cwd, out, err, color = false } = terminal;
  const { only } = choices;
  const config = loadConfig(cwd, choices.config);
  if (only)
    config.rules = config.rules.filter(({ rule }) => inGroup(rule.id, only));
  if (choices.paths.length) config.paths = choices.paths;
  if (choices.listsSkipped) {
    const { skipped } = openProject(config, cwd);
    out(skipped.join("\n") || "No files are skipped");
    return 0;
  }
  const { problems, fileCount, project } = lint(config, cwd);
  const { length: skipped } = project.skipped;
  if (fileCount === 0)
    throw new Error(
      skipped
        ? `Nothing to check: every file is generated or copied (see --skipped)`
        : `No source files found in: ${config.paths.join(", ")}`,
    );
  // Not in the report itself, which other programs read.
  if (skipped)
    err(
      `Skipped ${skipped} generated or copied ${skipped === 1 ? "file" : "files"}. List with --skipped`,
    );

  if (choices.ai) {
    const found = await askForReview(project, choices.ai, terminal);
    problems.push(...found.filter((p) => !only || inGroup(p.rule, only)));
    problems.sort(byPlace);
  }
  if (choices.save) {
    saveBaseline(cwd, problems);
    out(`Saved ${problems.length} known problems to ${BASELINE_FILE}`);
    return 0;
  }
  const fresh = newProblems(cwd, problems);
  const known = problems.length - fresh.length;
  out(choices.format({ problems: fresh, fileCount, known, only, color }));
  const errors = fresh.filter((p) => p.severity === "error").length;
  return errors > 0 || fresh.length - errors > choices.maxWarnings ? 1 : 0;
}

/** What the AI agent finds, without the places where a comment switches it off. */
async function askForReview(
  project: Project,
  {
    maxFiles,
    agent,
  }: { maxFiles: string; agent: ReturnType<typeof findAgent> },
  { err, ask = agent.ask }: Terminal,
): Promise<Problem[]> {
  const fileCount = project.files.length;
  if (!(fileCount <= Number(maxFiles)))
    throw new Error(
      `--ai would send ${fileCount} files to ${agent.name}, and the limit is ${maxFiles}. Name fewer paths, or raise it with --ai-max-files`,
    );
  const { name } = agent;
  const { problems, usd, unusable } = await reviewWithAgent(project, {
    name,
    ask,
  });
  const cost =
    usd === undefined
      ? ""
      : `, at a cost of about $${usd.toFixed(2)} at API prices`;
  err(`${name} reviewed ${fileCount} files${cost}`);
  if (unusable) err(`Left out ${unusable} incomplete findings from ${name}`);
  const sources = new Map(
    project.files.map((f) => [project.relative(f.fileName), f]),
  );
  return problems.filter(
    (p) => !isDisabled(sources.get(p.file)!, p.line - 1, p.rule),
  );
}

const listRules = () =>
  rules
    .map((r) => `${r.id.padEnd(34)} ${r.severity.padEnd(6)} ${r.description}`)
    .join("\n");

function init(cwd: string, out: Terminal["out"]): number {
  const file = path.join(cwd, CONFIG_FILE);
  if (fs.existsSync(file)) throw new Error(`${CONFIG_FILE} already exists`);
  fs.writeFileSync(file, JSON.stringify(starterConfig(cwd), null, 2) + "\n");
  out(`Created ${CONFIG_FILE}`);
  return 0;
}
