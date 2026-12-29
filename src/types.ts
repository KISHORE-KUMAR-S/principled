import type ts from "typescript";
import type { ClassModel } from "./class-model.ts";
import type { FunctionModel } from "./function-model.ts";
import type { Project } from "./project.ts";

export type Severity = "warn" | "error";

export interface Problem {
  file: string;
  line: number;
  column: number;
  rule: string;
  severity: Severity;
  /** What the problem is about, such as a class name. Unlike the line, it survives edits elsewhere in the file. */
  symbol: string;
  message: string;
}

export interface RuleContext<Options> {
  options: Options;
  project: Project;
  report: (node: ts.Node, symbol: string, message: string) => void;
}

/** What a rule wants to look at. The engine calls each one for every match. */
export interface Checks {
  file?(file: ts.SourceFile): void;
  class?(model: ClassModel): void;
  function?(model: FunctionModel): void;
  node?(node: ts.Node): void;
  finish?(): void;
}

export interface Rule<Options extends object = object> {
  id: string;
  description: string;
  severity: Severity;
  /** Default options. */
  options: Options;
  /** Filled-in options, for a rule whose defaults are empty lists. It shows what belongs in them. */
  example?: Options;
  create(context: RuleContext<Options>): Checks;
}

/** Gives create() the type of the rule's own options. */
export const defineRule = <Options extends object>(
  rule: Rule<Options>,
): Rule<Options> => rule;

/** What a config file may contain. */
export interface RawConfig {
  paths?: string[];
  ignore?: string[];
  rules?: Record<string, Severity | "off" | [Severity | "off", object?]>;
}

export interface Config {
  paths: string[];
  ignore: string[];
  rules: { rule: Rule; severity: Severity; options: object }[];
}
