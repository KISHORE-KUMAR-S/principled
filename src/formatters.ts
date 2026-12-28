import type { Problem } from './types.ts';
import { rules } from './rules/index.ts';

const NAMES: Record<string, string> = {
  srp: 'Single responsibility',
  ocp: 'Open/closed',
  lsp: 'Liskov substitution',
  isp: 'Interface segregation',
  dip: 'Dependency inversion',
  encapsulation: 'Encapsulation',
  abstraction: 'Abstraction',
  inheritance: 'Inheritance',
  polymorphism: 'Polymorphism',
};
const CODES = { bold: 1, dim: 2, underline: 4, red: 31, green: 32, yellow: 33, cyan: 36 };

/** Rules write their message as "what is wrong. What to do". */
function splitMessage(message: string) {
  const [, what, fix] = message.match(/^(.*?)(?:\. ([A-Z].*))?$/s) ?? [message, message];
  return { what, fix };
}

function severityCounts(problems: Problem[]) {
  const errors = problems.filter((p) => p.severity === 'error').length;
  return { errors, warnings: problems.length - errors };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Report {
  problems: Problem[];
  fileCount: number;
  /** How many problems the baseline hid. */
  known: number;
  color: boolean;
}

export const formatters: Record<string, (report: Report) => string> = {
  json: ({ problems }) => JSON.stringify(problems, null, 2),

  /** For AI assistants: how to act, each rule explained once, then one self-contained line per problem. */
  ai({ problems, fileCount }) {
    if (!problems.length) return `pillarlint: no problems in ${plural(fileCount, 'file')}.`;
    const { errors, warnings } = severityCounts(problems);
    const seen = rules.filter((r) => problems.some((p) => p.rule === r.id));
    return [
      `# pillarlint: ${plural(errors, 'error')} and ${plural(warnings, 'warning')} in ${plural(fileCount, 'file')}`,
      '',
      'These are design warning signs, not proven bugs. Before changing code:',
      '- Read the file and its callers, and judge whether the problem is real.',
      '- Keep behaviour the same, and run the project\'s tests after each change.',
      '- Fix errors before warnings, one problem at a time.',
      '- If the code is right as it is, leave it and say why. To silence it, put `// pillarlint-disable-next-line <rule> -- <reason>` above the line.',
      '- Don\'t raise a limit or turn a rule off just to make the check pass.',
      '',
      '## Rules',
      ...seen.map((r) => `- ${r.id} (${NAMES[r.id.split('/')[0]]}): ${r.description}`),
      '',
      '## Problems',
      'path:line:column | severity | rule | problem | suggested fix',
      ...problems.map((p) => {
        const { what, fix } = splitMessage(p.message);
        return [`${p.file}:${p.line}:${p.column}`, p.severity, p.rule, what, fix ?? '-'].join(' | ');
      }),
    ].join('\n');
  },

  /** Laid out like ESLint: a heading per file, a line per problem, and the suggested fix below it. */
  text({ problems, fileCount, known, color }) {
    const paint = (style: keyof typeof CODES, text: string) => (color ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text);
    const out = [];
    let file: string | undefined;
    for (const p of problems) {
      if (p.file !== file) out.push('', paint('underline', (file = p.file)));
      const isError = p.severity === 'error';
      const { what, fix } = splitMessage(p.message);
      const position = `${p.line}:${p.column}`.padStart(8);
      out.push(`${paint('dim', position)}  ${paint(isError ? 'red' : 'yellow', isError ? 'error  ' : 'warning')}  ${what}  ${paint('dim', p.rule)}`);
      if (fix) out.push(`${' '.repeat(19)}${paint('cyan', `→ ${fix}`)}`);
    }

    const { errors, warnings } = severityCounts(problems);
    const hidden = known ? ` (${plural(known, 'known problem')} hidden by the baseline)` : '';
    if (!problems.length) return paint('green', `✔ No problems in ${plural(fileCount, 'file')}${hidden}`);

    const counts = new Map<string, number>();
    for (const p of problems) counts.set(p.rule.split('/')[0], (counts.get(p.rule.split('/')[0]) ?? 0) + 1);
    out.push('', paint('bold', 'By principle'));
    for (const [id, count] of [...counts].sort((a, b) => b[1] - a[1])) out.push(`  ${String(count).padStart(4)}  ${NAMES[id]}`);
    const total = `✖ ${plural(problems.length, 'problem')} (${plural(errors, 'error')}, ${plural(warnings, 'warning')}) in ${plural(fileCount, 'file')}${hidden}`;
    out.push('', paint('bold', paint(errors ? 'red' : 'yellow', total)));
    return out.join('\n');
  },
};
