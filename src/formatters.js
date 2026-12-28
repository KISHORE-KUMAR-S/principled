export const formatters = {
  json: ({ problems }) => JSON.stringify(problems, null, 2),

  text({ problems, fileCount, known }) {
    const out = [];
    let file;
    for (const p of problems) {
      if (p.file !== file) out.push('', (file = p.file));
      out.push(`  ${`${p.line}:${p.column}`.padEnd(8)} ${p.severity.padEnd(6)} ${p.message}  (${p.rule})`);
    }
    const errors = problems.filter((p) => p.severity === 'error').length;
    out.push('', `${fileCount} files checked: ${errors} errors, ${problems.length - errors} warnings${known ? ` (${known} known problems hidden by the baseline)` : ''}`);
    return out.join('\n');
  },
};
