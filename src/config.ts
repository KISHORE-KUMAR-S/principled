import fs from "node:fs";
import path from "node:path";
import type { Config, RawConfig } from "./types.ts";
import { rules } from "./rules/index.ts";

export const CONFIG_FILE = "principled.config.json";
const SEVERITIES = ["off", "warn", "error"];
const KEYS = ["paths", "ignore", "rules"];

const defaultPaths = (cwd: string) =>
  fs.existsSync(path.join(cwd, "src")) ? ["src"] : ["."];

export function loadConfig(cwd: string, file?: string): Config {
  const full = path.resolve(cwd, file ?? CONFIG_FILE);
  if (!fs.existsSync(full)) {
    if (file) throw new Error(`Config file not found: ${full}`);
    return resolveConfig({}, cwd);
  }
  let raw: RawConfig;
  try {
    raw = JSON.parse(fs.readFileSync(full, "utf8")) as RawConfig;
  } catch (e) {
    throw new Error(`${full} is not valid JSON: ${(e as Error).message}`, {
      cause: e,
    });
  }
  return resolveConfig(raw, cwd);
}

/** Fills in defaults and rejects anything misspelled. */
export function resolveConfig(raw: RawConfig, cwd: string): Config {
  for (const key of Object.keys(raw))
    if (!KEYS.includes(key)) throw new Error(`Unknown config key "${key}"`);
  const settings = raw.rules ?? {};
  for (const id of Object.keys(settings))
    if (!rules.some((r) => r.id === id))
      throw new Error(`Unknown rule "${id}"`);
  return {
    paths: raw.paths ?? defaultPaths(cwd),
    ignore: raw.ignore ?? [],
    rules: rules.flatMap((rule) => {
      const setting = settings[rule.id] ?? rule.severity;
      const [severity, options = {}] = Array.isArray(setting)
        ? setting
        : [setting];
      if (!SEVERITIES.includes(severity))
        throw new Error(
          `${rule.id}: severity must be one of ${SEVERITIES.join(", ")}`,
        );
      for (const key of Object.keys(options))
        if (!(key in rule.options))
          throw new Error(`${rule.id}: unknown option "${key}"`);
      return severity === "off"
        ? []
        : [{ rule, severity, options: { ...rule.options, ...options } }];
    }),
  };
}

export function starterConfig(cwd: string): RawConfig {
  return {
    paths: defaultPaths(cwd),
    ignore: [],
    rules: Object.fromEntries(
      rules.map((r) => [
        r.id,
        Object.keys(r.options).length ? [r.severity, r.options] : r.severity,
      ]),
    ),
  };
}
