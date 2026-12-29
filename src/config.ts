import fs from "node:fs";
import path from "node:path";
import type { Config, RawConfig, Rule } from "./types.ts";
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

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** True when a value has the same form as the example: also inside lists and objects. */
function isLike(value: unknown, example: unknown): boolean {
  if (typeof example === "number")
    return typeof value === "number" && value >= 0;
  if (typeof example === "string")
    return typeof value === "string" && value !== "";
  if (Array.isArray(example))
    return Array.isArray(value) && value.every((v) => isLike(v, example[0]));
  if (!isObject(value) || !isObject(example)) return false;
  const values = new Map(Object.entries(value));
  const examples = Object.entries(example);
  return (
    values.size === examples.length &&
    examples.every(([key, e]) => isLike(values.get(key), e))
  );
}

function checkOptions({ id, options, example = options }: Rule, given: object) {
  const examples = Object.entries(example);
  for (const [key, value] of Object.entries(given)) {
    const found = examples.find(([name]) => name === key);
    if (!found) throw new Error(`${id}: unknown option "${key}"`);
    if (!isLike(value, found[1]))
      throw new Error(
        `${id}: "${key}" must look like ${JSON.stringify(found[1])}, not ${JSON.stringify(value)}`,
      );
    if (typeof value === "string") checkPattern(`${id}: "${key}"`, value);
  }
}

function checkPattern(name: string, pattern: string) {
  try {
    new RegExp(pattern);
  } catch (e) {
    throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
  }
}

function checkFolders(key: "paths" | "ignore", value: unknown) {
  if (value === undefined) return;
  if (!isLike(value, ["src"]))
    throw new Error(`"${key}" must be a list such as ["src"]`);
  const pattern = (value as string[]).find((v) => v.includes("*"));
  if (pattern)
    throw new Error(
      `"${key}" takes files and folders, not patterns such as "${pattern}"`,
    );
}

/** Fills in defaults and rejects what is misspelled or has the wrong form, so that no rule is off by accident. */
export function resolveConfig(raw: RawConfig, cwd: string): Config {
  if (!isObject(raw)) throw new Error("The config must be an object: { … }");
  for (const key of Object.keys(raw))
    if (!KEYS.includes(key)) throw new Error(`Unknown config key "${key}"`);
  checkFolders("paths", raw.paths);
  checkFolders("ignore", raw.ignore);
  const { rules: settings = {} } = raw;
  if (!isObject(settings))
    throw new Error(
      '"rules" must be an object such as { "srp/cohesion": "off" }',
    );
  for (const id of Object.keys(settings))
    if (!rules.some((r) => r.id === id))
      throw new Error(`Unknown rule "${id}"`);
  return {
    paths: raw.paths ?? defaultPaths(cwd),
    ignore: raw.ignore ?? [],
    rules: rules.flatMap((rule) => {
      const { [rule.id]: setting = rule.severity } = settings;
      const [severity, options = {}, ...rest] = Array.isArray(setting)
        ? setting
        : [setting];
      if (!SEVERITIES.includes(severity))
        throw new Error(
          `${rule.id}: severity must be one of ${SEVERITIES.join(", ")}`,
        );
      if (!isObject(options) || rest.length)
        throw new Error(
          `${rule.id}: use a severity, or ["${severity}", { …options }]`,
        );
      checkOptions(rule, options);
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
