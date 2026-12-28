import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { lint, resolveConfig } from "../src/index.ts";

export type Files = Record<string, string>;

/** Writes { 'src/a.ts': 'code' } to a temporary project that is removed after the test. */
export function project(t: TestContext, files: Files): string {
  const cwd = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "pillarlint-")),
  );
  t.after(() => fs.rmSync(cwd, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    fs.writeFileSync(path.join(cwd, name), text);
  }
  return cwd;
}

/** Runs one rule only and returns its problems. */
export function check(
  t: TestContext,
  rule: string,
  files: Files,
  options: object = {},
) {
  const cwd = project(t, files);
  return lint(
    resolveConfig({ paths: ["."], rules: { [rule]: ["error", options] } }, cwd),
    cwd,
  ).problems.filter((p) => p.rule === rule);
}
