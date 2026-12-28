import ts from 'typescript';
import { walk } from './ast.js';
import { ClassModel } from './class-model.js';
import { functionsIn } from './function-model.js';
import { Project } from './project.js';

/** Runs the configured rules and returns the problems, sorted by file and line. */
export function lint(config, cwd) {
  const project = new Project({ cwd, paths: config.paths, ignore: config.ignore });
  const problems = [];
  const checks = config.rules.map(({ rule, severity, options }) =>
    rule.create({
      options,
      project,
      report(node, symbol, message) {
        const file = node.getSourceFile();
        const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
        if (isDisabled(file, line, rule.id)) return;
        problems.push({ file: project.relative(file.fileName), line: line + 1, column: character + 1, rule: rule.id, severity, symbol, message });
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

  problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
  return { problems, fileCount: project.files.length };
}

/** `pillarlint-disable [rules]` covers the file, `pillarlint-disable-next-line [rules]` the next line. */
function isDisabled(file, line, rule) {
  const lines = file.text.split(/\r?\n/);
  const covers = (text, directive) => {
    const match = text?.match(new RegExp(`(?://|/\\*)\\s*${directive}(?![\\w-])([^*\\n]*)`));
    const listed = match?.[1].split('--')[0].split(/[\s,]+/).filter(Boolean);
    return Boolean(match) && (listed.length === 0 || listed.includes(rule));
  };
  return covers(lines[line - 1], 'pillarlint-disable-next-line') || lines.some((l) => covers(l, 'pillarlint-disable'));
}
