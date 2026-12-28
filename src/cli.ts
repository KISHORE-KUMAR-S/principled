import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BASELINE_FILE, newProblems, saveBaseline } from './baseline.ts';
import { CONFIG_FILE, loadConfig, starterConfig } from './config.ts';
import { lint } from './engine.ts';
import { formatters } from './formatters.ts';
import { rules } from './rules/index.ts';

const HELP = `pillarlint [paths...]

  --init               create ${CONFIG_FILE}
  --rules              list the rules
  --config <file>      use another config file
  --format <name>      ${Object.keys(formatters).join(' or ')}
  --max-warnings <n>   fail when there are more than n warnings
  --save-baseline      accept today's problems; later runs show only new ones

Exit codes: 0 passed, 1 problems found, 2 could not run`;

interface Terminal {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  color?: boolean;
}

/** Returns the exit code. */
export function run(argv: string[], { cwd, out, err, color = false }: Terminal): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        init: { type: 'boolean' },
        rules: { type: 'boolean' },
        config: { type: 'string' },
        format: { type: 'string', default: 'text' },
        'max-warnings': { type: 'string' },
        'save-baseline': { type: 'boolean' },
      },
    });
    if (values.help) return out(HELP), 0;
    if (values.rules) return out(rules.map((r) => `${r.id.padEnd(34)} ${r.severity.padEnd(6)} ${r.description}`).join('\n')), 0;
    if (values.init) return init(cwd, out);

    const format = Object.hasOwn(formatters, values.format) && formatters[values.format];
    if (!format) throw new Error(`Unknown format "${values.format}"`);
    const limit = values['max-warnings'] === undefined ? Infinity : Number(values['max-warnings']);
    if (!(limit >= 0)) throw new Error('--max-warnings needs a number, 0 or higher');
    if (values['save-baseline'] && positionals.length) throw new Error('--save-baseline covers the whole project, so it takes no paths');

    const config = loadConfig(cwd, values.config);
    if (positionals.length) config.paths = positionals;
    const { problems, fileCount } = lint(config, cwd);
    if (fileCount === 0) throw new Error(`No source files found in: ${config.paths.join(', ')}`);

    if (values['save-baseline']) {
      saveBaseline(cwd, problems);
      return out(`Saved ${problems.length} known problems to ${BASELINE_FILE}`), 0;
    }
    const fresh = newProblems(cwd, problems);
    out(format({ problems: fresh, fileCount, known: problems.length - fresh.length, color }));
    const errors = fresh.filter((p) => p.severity === 'error').length;
    return errors > 0 || fresh.length - errors > limit ? 1 : 0;
  } catch (e) {
    err(`pillarlint: ${(e as Error).message}`);
    return 2;
  }
}

function init(cwd: string, out: Terminal['out']): number {
  const file = path.join(cwd, CONFIG_FILE);
  if (fs.existsSync(file)) throw new Error(`${CONFIG_FILE} already exists`);
  fs.writeFileSync(file, JSON.stringify(starterConfig(cwd), null, 2) + '\n');
  out(`Created ${CONFIG_FILE}`);
  return 0;
}
