import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { run } from '../src/cli.js';
import { project } from './helpers.js';

const BAD = 'export class CartStore { items = []; }\n';
const cli = (cwd, ...args) => {
  const output = [];
  const code = run(args, { cwd, out: (s) => output.push(s), err: (s) => output.push(s) });
  return { code, output: output.join('\n') };
};

test('warnings pass unless --max-warnings says otherwise', (t) => {
  const cwd = project(t, { 'src/a.ts': BAD });
  assert.equal(cli(cwd).code, 0);
  assert.equal(cli(cwd, '--max-warnings', '0').code, 1);
});

test('errors fail', (t) => {
  const cwd = project(t, { 'src/a.ts': BAD, 'pillarlint.config.json': '{"rules":{"encapsulation/no-exposed-state":"error"}}' });
  assert.equal(cli(cwd).code, 1);
});

test('the baseline hides known problems, even after they move, but not new ones', (t) => {
  const cwd = project(t, { 'src/a.ts': BAD });
  assert.equal(cli(cwd, '--save-baseline').code, 0);
  fs.writeFileSync(path.join(cwd, 'src/a.ts'), `\n\n${BAD}`);
  assert.equal(cli(cwd, '--max-warnings', '0').code, 0);
  fs.writeFileSync(path.join(cwd, 'src/b.ts'), BAD);
  assert.equal(cli(cwd, '--max-warnings', '0').code, 1);
});

test('comments switch rules off', (t) => {
  const quiet = (text) => cli(project(t, { 'src/a.ts': text }), '--max-warnings', '0').code;
  assert.equal(quiet('export class CartStore {\n  // pillarlint-disable-next-line encapsulation/no-exposed-state -- legacy\n  items = [];\n}'), 0);
  assert.equal(quiet(`/* pillarlint-disable */\n${BAD}`), 0);
  assert.equal(quiet(`// pillarlint-disable srp/cohesion\n${BAD}`), 1);
});

test('--init writes a config that loads, and never overwrites one', (t) => {
  const cwd = project(t, { 'src/a.ts': 'export {};' });
  assert.equal(cli(cwd, '--init').code, 0);
  assert.equal(cli(cwd).code, 0);
  assert.equal(cli(cwd, '--init').code, 2);
});

test('mistakes exit with 2 and say why', (t) => {
  const cwd = project(t, { 'src/a.ts': BAD, 'bad.json': '{"rules":{"srp/nope":"warn"}}', 'empty/x.txt': '' });
  assert.match(cli(cwd, '--config', 'bad.json').output, /Unknown rule "srp\/nope"/);
  for (const args of [['--config', 'bad.json'], ['--config', 'none.json'], ['--format', 'xml'], ['--max-warnings', 'x'], ['missing'], ['empty'], ['--what']]) {
    assert.equal(cli(cwd, ...args).code, 2, args.join(' '));
  }
});

test('json output', (t) => {
  const cwd = project(t, { 'src/a.ts': BAD });
  const [problem] = JSON.parse(cli(cwd, '--format', 'json').output);
  assert.deepEqual([problem.file, problem.line, problem.rule], ['src/a.ts', 1, 'encapsulation/no-exposed-state']);
});
