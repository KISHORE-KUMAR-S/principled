export { lint } from "./engine.ts";
export { loadConfig, resolveConfig } from "./config.ts";
export { rules } from "./rules/index.ts";
export type {
  Checks,
  Config,
  Problem,
  RawConfig,
  Rule,
  RuleContext,
  Severity,
} from "./types.ts";
