import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Sample } from "./samples.ts";
import { GUIDANCE, askClaude, reviewWithClaude } from "../src/claude.ts";
import { openProject } from "../src/engine.ts";
import { PRINCIPLES } from "../src/principles.ts";
import { type Problem, lint, resolveConfig } from "../src/index.ts";

export interface Review {
  found: string[];
  ms: number;
  usd: number;
}

export type Reviewer = (sample: Sample) => Promise<Review>;

type Model = { model: string; effort: string };

async function inTemporaryProject<T>(
  sample: Sample,
  use: (cwd: string) => Promise<T> | T,
): Promise<T> {
  const cwd = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "pillarlint-bench-")),
  );
  try {
    for (const [name, text] of Object.entries(sample.files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      fs.writeFileSync(path.join(cwd, name), text);
    }
    return await use(cwd);
  } finally {
    fs.rmSync(cwd, { recursive: true });
  }
}

const principlesOf = (problems: Problem[]) => [
  ...new Set(problems.map((p) => p.rule.split("/")[0])),
];

export const pillarlint: Reviewer = (sample) =>
  inTemporaryProject(sample, (cwd) => {
    const start = performance.now();
    const { problems } = lint(resolveConfig({ paths: ["."] }, cwd), cwd);
    return {
      found: principlesOf(problems),
      ms: performance.now() - start,
      usd: 0,
    };
  });

/** pillarlint --ai: the rules and a Claude review of every file. */
export const pillarlintAi =
  (options: Model): Reviewer =>
  (sample) =>
    inTemporaryProject(sample, async (cwd) => {
      const start = performance.now();
      const config = resolveConfig({ paths: ["."] }, cwd);
      const project = openProject(config, cwd);
      const { problems } = lint(config, cwd, project);
      const review = await reviewWithClaude(project, askClaude(options));
      return {
        found: principlesOf([...problems, ...review.problems]),
        ms: performance.now() - start,
        usd: review.usd,
      };
    });

const SCHEMA = {
  type: "object",
  properties: {
    violations: { type: "array", items: { type: "string", enum: PRINCIPLES } },
  },
  required: ["violations"],
  additionalProperties: false,
};

/** Claude on its own, given the whole sample at once. */
export const claude =
  (options: Model): Reviewer =>
  async (sample) => {
    const prompt = Object.entries(sample.files)
      .map(([name, text]) => `<file path="${name}">\n${text}\n</file>`)
      .join("\n");
    const { output, ms, usd } = await askClaude(options)({
      system: GUIDANCE,
      prompt,
      schema: SCHEMA,
    });
    return {
      found: [...new Set((output as { violations: string[] }).violations)],
      ms,
      usd,
    };
  };
