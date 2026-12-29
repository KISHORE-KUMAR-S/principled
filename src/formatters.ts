import type { Problem } from "./types.ts";
import { GROUPS, type Group, NAMES, principleOf } from "./principles.ts";
import { rules } from "./rules/index.ts";

const CODES = {
  bold: 1,
  dim: 2,
  underline: 4,
  red: 31,
  green: 32,
  yellow: 33,
  cyan: 36,
};

/** Rules write their message as "what is wrong. What to do". */
function splitMessage(message: string) {
  const [, what, fix] = message.match(/^(.*?)(?:\. ([A-Z].*))?$/s) ?? [
    message,
    message,
  ];
  return { what, fix };
}

function severityCounts(problems: Problem[]) {
  const errors = problems.filter((p) => p.severity === "error").length;
  return { errors, warnings: problems.length - errors };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

interface Report {
  problems: Problem[];
  fileCount: number;
  /** How many problems the baseline hid. */
  known: number;
  /** Set when only one group was checked. */
  only?: Group;
  color: boolean;
}

export const formatters: Record<string, (report: Report) => string> = {
  json: ({ problems }) => JSON.stringify(problems, null, 2),

  /** For AI assistants: how to act, each rule explained once, then one self-contained line per problem. */
  ai({ problems, fileCount }) {
    if (!problems.length)
      return `principled: no problems in ${plural(fileCount, "file")}.`;
    const { errors, warnings } = severityCounts(problems);
    const seen = rules.filter((r) => problems.some((p) => p.rule === r.id));
    return [
      `# principled: ${plural(errors, "error")} and ${plural(warnings, "warning")} in ${plural(fileCount, "file")}`,
      "",
      "These are design warning signs, not proven bugs. Before changing code:",
      "- Read the file and its callers, and judge whether the problem is real.",
      "- Keep behaviour the same, and run the project's tests after each change.",
      "- Fix errors before warnings, one problem at a time.",
      "- If the code is right as it is, leave it and say why. To silence it, put `// principled-disable-next-line <rule> -- <reason>` above the line.",
      "- Don't raise a limit or turn a rule off just to make the check pass.",
      "",
      "## Rules",
      ...seen.map(
        (r) => `- ${r.id} (${NAMES[principleOf(r.id)]}): ${r.description}`,
      ),
      ...(problems.some((p) => !rules.some((r) => r.id === p.rule))
        ? [
            "- <principle>/<name of an AI agent>: found by an AI review, not a fixed rule. Check these with extra care.",
          ]
        : []),
      "",
      "## Problems",
      "path:line:column | severity | rule | problem | suggested fix",
      ...problems.map((p) => {
        const { what, fix } = splitMessage(p.message);
        return [
          `${p.file}:${p.line}:${p.column}`,
          p.severity,
          p.rule,
          what,
          fix ?? "-",
        ].join(" | ");
      }),
    ].join("\n");
  },

  /** A short prompt in "caveman" style, to paste into an AI agent: check each problem first, then fix the real ones. */
  summary({ problems, fileCount }) {
    if (!problems.length)
      return `principled: ${plural(fileCount, "file")} checked. No problem. Nothing to do.`;
    const { errors, warnings } = severityCounts(problems);
    const files = [...new Set(problems.map((p) => p.file))];
    return [
      `TASK: verify, then fix SOLID/OOP problems. ${plural(errors, "error")}, ${plural(warnings, "warning")}, ${plural(files.length, "file")}.`,
      "",
      "VERIFY EACH",
      "- Linter guess. Can be wrong. Read code + callers first.",
      "- Mark REAL or FALSE. One-line why.",
      "",
      "FIX REAL ONLY",
      "- ERROR first. One problem at a time. Small diff.",
      "- Behaviour same. Public API same, unless fix needs change: then update callers.",
      "- No new abstraction without need. No unrelated edit.",
      "- FALSE: leave code. No raise limit, no turn rule off.",
      "- Fix big or risky: stop, ask user.",
      "",
      "CHECK",
      "- Run typecheck + tests after each fix. Then run principled again.",
      "- Not run = say not run.",
      "",
      "REPORT: path:line | REAL/FALSE | why | what changed",
      "",
      "PROBLEMS",
      ...files.flatMap((file) => [
        file,
        ...problems
          .filter((p) => p.file === file)
          .map((p) => {
            const { what, fix } = splitMessage(p.message);
            return `  L${p.line} ${p.severity === "error" ? "ERROR " : ""}${p.rule}: ${what}${fix ? ` -> ${fix}` : ""}`;
          }),
      ]),
    ].join("\n");
  },

  /** Laid out like ESLint: a heading per file, a line per problem, and the suggested fix below it. */
  text({ problems, fileCount, known, only, color }) {
    const paint = (style: keyof typeof CODES, text: string) =>
      color ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text;
    const out = [];
    let file: string | undefined;
    for (const p of problems) {
      if (p.file !== file) out.push("", paint("underline", (file = p.file)));
      const isError = p.severity === "error";
      const { what, fix } = splitMessage(p.message);
      const position = `${p.line}:${p.column}`.padStart(8);
      out.push(
        `${paint("dim", position)}  ${paint(isError ? "red" : "yellow", isError ? "error  " : "warning")}  ${what}  ${paint("dim", p.rule)}`,
      );
      if (fix) out.push(`${" ".repeat(19)}${paint("cyan", `→ ${fix}`)}`);
    }

    const { errors, warnings } = severityCounts(problems);
    const hidden = known
      ? ` (${plural(known, "known problem")} hidden by the baseline)`
      : "";
    if (!problems.length)
      return paint(
        "green",
        `✔ No problems in ${plural(fileCount, "file")}${hidden}`,
      );

    const counts = new Map<string, number>();
    for (const p of problems)
      counts.set(
        principleOf(p.rule),
        (counts.get(principleOf(p.rule)) ?? 0) + 1,
      );
    for (const { title, ids } of only
      ? [GROUPS[only]]
      : Object.values(GROUPS)) {
      out.push("", paint("bold", title));
      for (const id of ids) {
        const line = `  ${String(counts.get(id) ?? 0).padStart(4)}  ${NAMES[id]}`;
        out.push(counts.has(id) ? line : paint("dim", line));
      }
    }
    const total = `✖ ${plural(problems.length, "problem")} (${plural(errors, "error")}, ${plural(warnings, "warning")}) in ${plural(fileCount, "file")}${hidden}`;
    out.push("", paint("bold", paint(errors ? "red" : "yellow", total)));
    return out.join("\n");
  },
};
