import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { BASELINE_FILE, newProblems, saveBaseline } from "./baseline.ts";
import { CONFIG_FILE, loadConfig, starterConfig } from "./config.ts";
import { type Ask, askClaude, reviewWithClaude } from "./claude.ts";
import { byPlace, isDisabled, lint, openProject } from "./engine.ts";
import { formatters } from "./formatters.ts";
import { GROUPS, type Group, inGroup } from "./principles.ts";
import { rules } from "./rules/index.ts";

const HELP = `pillarlint [paths...]

  --init               create ${CONFIG_FILE}
  --rules              list the rules
  --config <file>      use another config file
  --format <name>      ${Object.keys(formatters).join(", ")} (summary is a short prompt for an AI agent)
  --only <group>       ${Object.keys(GROUPS).join(" or ")}; default both
  --max-warnings <n>   fail when there are more than n warnings
  --ai                 also have Claude review each file (sends the code to Claude, uses your plan or credit)
  --ai-max-files <n>   refuse to send more files than this; default 20
  --model, --effort    for --ai; default claude-opus-5-6 and medium
  --save-baseline      accept today's problems; later runs show only new ones

Exit codes: 0 passed, 1 problems found, 2 could not run`;

interface Terminal {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  color?: boolean;
  /** Replaces the call to Claude in tests. */
  ask?: Ask;
}

/** Returns the exit code. */
export async function run(
  argv: string[],
  { cwd, out, err, color = false, ask }: Terminal,
): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        init: { type: "boolean" },
        rules: { type: "boolean" },
        config: { type: "string" },
        format: { type: "string", default: "text" },
        only: { type: "string" },
        "max-warnings": { type: "string" },
        "save-baseline": { type: "boolean" },
        ai: { type: "boolean" },
        "ai-max-files": { type: "string", default: "20" },
        model: { type: "string", default: "claude-opus-5-6" },
        effort: { type: "string", default: "medium" },
      },
    });
    if (values.help) return (out(HELP), 0);
    if (values.rules)
      return (
        out(
          rules
            .map(
              (r) =>
                `${r.id.padEnd(34)} ${r.severity.padEnd(6)} ${r.description}`,
            )
            .join("\n"),
        ),
        0
      );
    if (values.init) return init(cwd, out);

    const format =
      Object.hasOwn(formatters, values.format) && formatters[values.format];
    if (!format) throw new Error(`Unknown format "${values.format}"`);
    const limit =
      values["max-warnings"] === undefined
        ? Infinity
        : Number(values["max-warnings"]);
    if (!(limit >= 0))
      throw new Error("--max-warnings needs a number, 0 or higher");
    if (values["save-baseline"] && positionals.length)
      throw new Error(
        "--save-baseline covers the whole project, so it takes no paths",
      );

    if (values.only !== undefined && !Object.hasOwn(GROUPS, values.only))
      throw new Error(
        `--only takes ${Object.keys(GROUPS).join(" or ")}, not "${values.only}"`,
      );
    if (values["save-baseline"] && values.only)
      throw new Error(
        "--save-baseline covers every rule, so it can't be used with --only",
      );
    const only = values.only as Group | undefined;

    const config = loadConfig(cwd, values.config);
    if (only)
      config.rules = config.rules.filter(({ rule }) => inGroup(rule.id, only));
    if (positionals.length) config.paths = positionals;
    const project = openProject(config, cwd);
    const { problems, fileCount } = lint(config, cwd, project);
    if (fileCount === 0)
      throw new Error(`No source files found in: ${config.paths.join(", ")}`);

    if (values.ai) {
      const most = Number(values["ai-max-files"]);
      if (!(fileCount <= most))
        throw new Error(
          `--ai would send ${fileCount} files to Claude, and the limit is ${values["ai-max-files"]}. Name fewer paths, or raise it with --ai-max-files`,
        );
      const review = await reviewWithClaude(
        project,
        ask ?? askClaude({ model: values.model, effort: values.effort }),
      );
      const sources = new Map(
        project.files.map((f) => [project.relative(f.fileName), f]),
      );
      problems.push(
        ...review.problems.filter(
          (p) =>
            (!only || inGroup(p.rule, only)) &&
            !isDisabled(sources.get(p.file)!, p.line - 1, p.rule),
        ),
      );
      problems.sort(byPlace);
      err(
        `Claude reviewed ${fileCount} files, at a cost of about $${review.usd.toFixed(2)} at API prices`,
      );
    }
    if (values["save-baseline"]) {
      saveBaseline(cwd, problems);
      return (
        out(`Saved ${problems.length} known problems to ${BASELINE_FILE}`),
        0
      );
    }
    const fresh = newProblems(cwd, problems);
    out(
      format({
        problems: fresh,
        fileCount,
        known: problems.length - fresh.length,
        only,
        color,
      }),
    );
    const errors = fresh.filter((p) => p.severity === "error").length;
    return errors > 0 || fresh.length - errors > limit ? 1 : 0;
  } catch (e) {
    err(`pillarlint: ${(e as Error).message}`);
    return 2;
  }
}

function init(cwd: string, out: Terminal["out"]): number {
  const file = path.join(cwd, CONFIG_FILE);
  if (fs.existsSync(file)) throw new Error(`${CONFIG_FILE} already exists`);
  fs.writeFileSync(file, JSON.stringify(starterConfig(cwd), null, 2) + "\n");
  out(`Created ${CONFIG_FILE}`);
  return 0;
}
