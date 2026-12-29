import ts from "typescript";
import type { Config, Problem } from "./types.ts";
import { walk } from "./ast.ts";
import { ClassModel } from "./class-model.ts";
import { functionsIn } from "./function-model.ts";
import { WHILE_CHECKING, checkMemory } from "./memory.ts";
import { Project } from "./project.ts";

/** Not a rule, so it can't be switched off: a clean result has to mean that everything was checked. */
const NOT_CHECKED = "not-checked";

const isOverflow = (e: unknown) => e instanceof RangeError;

export function openProject(config: Config, cwd: string): Project {
  const settings = { cwd, paths: config.paths, ignore: config.ignore };
  try {
    return new Project(settings);
  } catch (e) {
    if (!isOverflow(e)) throw e;
    return new Project({ ...settings, skipDeepFiles: true });
  }
}

export interface Result {
  problems: Problem[];
  fileCount: number;
  /** Not always the one that was passed in: see `lint`. */
  project: Project;
}

/** Runs the configured rules and returns the problems, sorted by file and line. If a file overflows the stack, it starts again without the deeply nested ones. */
export function lint(
  config: Config,
  cwd: string,
  project = openProject(config, cwd),
): Result {
  try {
    return runRules(config, project);
  } catch (e) {
    if (!isOverflow(e) || project.skipsDeepFiles) throw e;
    const { paths, ignore } = config;
    return runRules(
      config,
      new Project({ cwd, paths, ignore, skipDeepFiles: true }),
    );
  }
}

function runRules(config: Config, project: Project): Result {
  const problems: Problem[] = project.unchecked.map((u) => ({
    ...u,
    rule: NOT_CHECKED,
    severity: "error",
    symbol: "file",
  }));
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
    checkMemory(WHILE_CHECKING, project.characters);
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
  const files = new Set([
    ...project.files.map((f) => project.relative(f.fileName)),
    ...project.unchecked.map((u) => u.file),
  ]);
  return { problems, fileCount: files.size, project };
}

export const byPlace = (a: Problem, b: Problem) =>
  a.file.localeCompare(b.file) ||
  a.line - b.line ||
  a.rule.localeCompare(b.rule);

const DIRECTIVE =
  /(?:\/\/|\/\*)\s*principled-disable(-next-line)?(?![\w-])([^*\r\n]*)/g;

/** Text that only looks like a comment: it is inside a string, a template, JSX text or a regular expression. */
function isInText(file: ts.SourceFile, position: number): boolean {
  let node: ts.Node = file;
  for (;;) {
    const child: ts.Node | undefined = ts.forEachChild(node, (c) =>
      c.getStart(file) <= position && position < c.end ? c : undefined,
    );
    if (!child) break;
    node = child;
  }
  return (
    ts.isStringLiteralLike(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddleOrTemplateTail(node) ||
    ts.isJsxText(node) ||
    ts.isRegularExpressionLiteral(node)
  );
}

/** `principled-disable [rules]` covers the file, `principled-disable-next-line [rules]` the next line. */
export function isDisabled(
  file: ts.SourceFile,
  line: number,
  rule: string,
): boolean {
  for (const match of file.text.matchAll(DIRECTIVE)) {
    const [, nextLine, rest] = match;
    const listed = rest
      .split("--")[0]
      .split(/[\s,]+/)
      .filter(Boolean);
    if (listed.length && !listed.includes(rule)) continue;
    if (
      nextLine &&
      file.getLineAndCharacterOfPosition(match.index).line !== line - 1
    )
      continue;
    if (!isInText(file, match.index)) return true;
  }
  return false;
}
