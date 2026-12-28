import fs from 'node:fs';
import path from 'node:path';
import { rules } from './rules/index.js';

export const CONFIG_FILE = 'pillarlint.config.json';
const SEVERITIES = ['off', 'warn', 'error'];
const KEYS = ['paths', 'ignore', 'rules'];

const defaultPaths = (cwd) => (fs.existsSync(path.join(cwd, 'src')) ? ['src'] : ['.']);

export function loadConfig(cwd, file) {
  const full = path.resolve(cwd, file ?? CONFIG_FILE);
  if (!fs.existsSync(full)) {
    if (file) throw new Error(`Config file not found: ${full}`);
    return resolveConfig({}, cwd);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    throw new Error(`${full} is not valid JSON: ${e.message}`);
  }
  return resolveConfig(raw, cwd);
}

/** Fills in defaults and rejects anything misspelled. */
export function resolveConfig(raw, cwd) {
  for (const key of Object.keys(raw)) if (!KEYS.includes(key)) throw new Error(`Unknown config key "${key}"`);
  const settings = raw.rules ?? {};
  for (const id of Object.keys(settings)) if (!rules.some((r) => r.id === id)) throw new Error(`Unknown rule "${id}"`);
  return {
    paths: raw.paths ?? defaultPaths(cwd),
    ignore: raw.ignore ?? [],
    rules: rules.map((rule) => {
      const [severity, options = {}] = [settings[rule.id] ?? rule.severity].flat();
      if (!SEVERITIES.includes(severity)) throw new Error(`${rule.id}: severity must be one of ${SEVERITIES.join(', ')}`);
      for (const key of Object.keys(options)) if (!(key in rule.options)) throw new Error(`${rule.id}: unknown option "${key}"`);
      return { rule, severity, options: { ...rule.options, ...options } };
    }).filter((r) => r.severity !== 'off'),
  };
}

export function starterConfig(cwd) {
  return {
    paths: defaultPaths(cwd),
    ignore: [],
    rules: Object.fromEntries(rules.map((r) => [r.id, Object.keys(r.options).length ? [r.severity, r.options] : r.severity])),
  };
}
