import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Sample } from './samples.ts';
import { lint, resolveConfig } from '../src/index.ts';

export const PRINCIPLES = ['srp', 'ocp', 'lsp', 'isp', 'dip', 'encapsulation', 'abstraction', 'inheritance', 'polymorphism'] as const;
export type Principle = (typeof PRINCIPLES)[number];

export interface Review {
  found: string[];
  ms: number;
  usd: number;
}

export type Reviewer = (sample: Sample) => Promise<Review>;

export const pillarlint: Reviewer = async (sample) => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pillarlint-bench-')));
  try {
    for (const [name, text] of Object.entries(sample.files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      fs.writeFileSync(path.join(cwd, name), text);
    }
    const start = performance.now();
    const { problems } = lint(resolveConfig({ paths: ['.'] }, cwd), cwd);
    return { found: [...new Set(problems.map((p) => p.rule.split('/')[0]))], ms: performance.now() - start, usd: 0 };
  } finally {
    fs.rmSync(cwd, { recursive: true });
  }
};

const SYSTEM = `You review TypeScript and JavaScript for clear violations of the SOLID principles and the four pillars of OOP.
Report a principle only when the code clearly breaks it and a careful senior reviewer would ask for a change. Many samples are fine: for those, return an empty list.
Framework conventions are not violations: Angular component fields are public for the template, Next.js Server Components may fetch data, and data-only classes may have public fields.
Judge only the code shown. Names that are not defined in it exist elsewhere.`;

const SCHEMA = JSON.stringify({
  type: 'object',
  properties: { violations: { type: 'array', items: { type: 'string', enum: PRINCIPLES } } },
  required: ['violations'],
  additionalProperties: false,
});

/** Claude through the Claude Code CLI, with no tools, settings or project context. Uses your own sign-in. */
export const claude = ({ model, effort }: { model: string; effort: string }): Reviewer => async (sample) => {
  const prompt = Object.entries(sample.files).map(([name, text]) => `<file path="${name}">\n${text}\n</file>`).join('\n');
  const args = [
    '-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--model', model, '--effort', effort, '--system-prompt', SYSTEM, '--output-format', 'json', '--json-schema', SCHEMA,
  ];
  const reply = JSON.parse(await exec('claude', args, prompt));
  const found = reply.structured_output?.violations;
  if (reply.is_error || !Array.isArray(found)) throw new Error(`No usable answer from Claude: ${reply.result ?? reply.subtype}`);
  return { found: [...new Set<string>(found)], ms: reply.duration_ms, usd: reply.total_cost_usd };
};

function exec(command: string, args: string[], input: string) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { cwd: os.tmpdir(), timeout: 120_000 });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} exited with ${code}: ${(err || out).slice(0, 300)}`))));
    child.stdin.end(input);
  });
}
