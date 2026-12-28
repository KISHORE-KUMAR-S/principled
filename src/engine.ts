import ts from "typescript";
import type { Config, Problem } from "./types.ts";
import { walk } from "./ast.ts";
import { ClassModel } from "./class-model.ts";
import { functionsIn } from "./function-model.ts";
import { Project } from "./project.ts";

export const openProject = (config: Config, cwd: string) =>
  new Project({ cwd, paths: config.paths, ignore: config.ignore });

/** Runs the configured rules and returns the problems, sorted by file and line. */
export function lint(
  config: Config,
  cwd: string,
  project = openProject(config, cwd),
): { problems: Problem[]; fileCount: number } {
  const problems: Problem[] = [];
  const checks = config.rules.map(({ rule, severity, options }) =>
    rule.create({
      options,
      project,
      report(node, symbol, message) {
        const file = node.getSourceFile();
        const { line, character } = file.getLineAndCharacterOfPosition(
          node.getStart(file),
        );
        if (isDisabled(file, line, rule.id)) return;
        problems.push({
          file: project.relative(file.fileName),
          line: line + 1,
          column: character + 1,
          rule: rule.id,
          severity,
          symbol,
          message,
        });
      },
    }),
  );

  for (const file of project.files) {
    for (const check of checks) check.file?.(file);
    for (const model of functionsIn(file, project)) {
      for (const check of checks) check.function?.(model);
    }
    walk(file, (node) => {
      if (ts.isClassDeclaration(node)) {
        const model = new ClassModel(node, project);
        for (const check of checks) check.class?.(model);
      }
      for (const check of checks) check.node?.(node);
    });
  }
  for (const check of checks) check.finish?.();

  problems.sort(byPlace);
  return { problems, fileCount: project.files.length };
}

export const byPlace = (a: Problem, b: Problem) =>
  a.file.localeCompare(b.file) ||
  a.line - b.line ||
  a.rule.localeCompare(b.rule);

/** `pillarlint-disable [rules]` covers the file, `pillarlint-disable-next-line [rules]` the next line. */
export function isDisabled(
  file: ts.SourceFile,
  line: number,
  rule: string,
): boolean {
  const lines = file.text.split(/\r?\n/);
  const covers = (text: string | undefined, directive: string) => {
    const match = text?.match(
      new RegExp(`(?://|/\\*)\\s*${directive}(?![\\w-])([^*\\n]*)`),
    );
    if (!match) return false;
    const listed = match[1]
      .split("--")[0]
      .split(/[\s,]+/)
      .filter(Boolean);
    return listed.length === 0 || listed.includes(rule);
  };
  return (
    covers(lines[line - 1], "pillarlint-disable-next-line") ||
    lines.some((l) => covers(l, "pillarlint-disable"))
  );
}
