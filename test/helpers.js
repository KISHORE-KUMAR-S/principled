import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lint, resolveConfig } from '../src/index.js';

/** Writes { 'src/a.ts': 'code' } to a temporary project that is removed after the test. */
export function project(t, files) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pillarlint-')));
  t.after(() => fs.rmSync(cwd, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    fs.writeFileSync(path.join(cwd, name), text);
  }
  return cwd;
}

/** Runs one rule only and returns its problems. */
export function check(t, rule, files, options = {}) {
  const cwd = project(t, files);
  return lint(resolveConfig({ paths: ['.'], rules: { [rule]: ['error', options] } }, cwd), cwd).problems.filter((p) => p.rule === rule);
}
