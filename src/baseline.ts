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

function readCounts(file: string): Record<string, number> {
  let counts: unknown;
  try {
    counts = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // reported below, like any other content that isn't a baseline
  }
  const isBaseline =
    typeof counts === "object" &&
    counts !== null &&
    !Array.isArray(counts) &&
    Object.values(counts).every((n) => typeof n === "number");
  if (!isBaseline)
    throw new Error(
      `${file} is not a baseline. Write it again with --save-baseline`,
    );
  return counts as Record<string, number>;
}

/** Drops the problems the baseline already knows about. */
export function newProblems(cwd: string, problems: Problem[]): Problem[] {
  const file = path.join(cwd, BASELINE_FILE);
  if (!fs.existsSync(file)) return problems;
  const left = readCounts(file);
  return problems.filter((p) => !(left[keyOf(p)] > 0 && left[keyOf(p)]--));
}
