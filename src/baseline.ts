import fs from "node:fs";
import path from "node:path";

import type { Problem } from "./types.ts";

export const BASELINE_FILE = "principled.baseline.json";

// No line numbers: moving code must not make an old problem look new.
const keyOf = (p: Problem) => `${p.file} | ${p.rule} | ${p.symbol}`;

export function saveBaseline(cwd: string, problems: Problem[]): void {
  const counts: Record<string, number> = {};
  for (const p of problems) counts[keyOf(p)] = (counts[keyOf(p)] ?? 0) + 1;
  fs.writeFileSync(
    path.join(cwd, BASELINE_FILE),
    JSON.stringify(counts, null, 2) + "\n",
  );
}

/** Drops the problems the baseline already knows about. */
export function newProblems(cwd: string, problems: Problem[]): Problem[] {
  const file = path.join(cwd, BASELINE_FILE);
  if (!fs.existsSync(file)) return problems;
  const left = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
    string,
    number
  >;
  return problems.filter((p) => !(left[keyOf(p)] > 0 && left[keyOf(p)]--));
}
