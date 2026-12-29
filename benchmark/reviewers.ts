import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Sample } from "./samples.ts";
import { askClaude } from "../src/agents.ts";
import { GUIDANCE, reviewWithAgent } from "../src/review.ts";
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
    fs.mkdtempSync(path.join(os.tmpdir(), "principled-bench-")),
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

export const principled: Reviewer = (sample) =>
  inTemporaryProject(sample, (cwd) => {
    const start = performance.now();
    const { problems } = lint(resolveConfig({ paths: ["."] }, cwd), cwd);
    return {
      found: principlesOf(problems),
      ms: performance.now() - start,
      usd: 0,
    };
  });

/** The rules of a version on npm, such as "0.1.0", run the way a user would. */
export function published(version: string): Reviewer {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "principled-version-"));
  process.on("exit", () => fs.rmSync(folder, { recursive: true }));
  fs.writeFileSync(path.join(folder, "package.json"), "{}");
  execFileSync("npm", ["install", "--silent", `principled@${version}`], {
    cwd: folder,
  });
  const bin = path.join(folder, "node_modules/principled/dist/bin.js");
  return (sample) =>
    inTemporaryProject(sample, (cwd) => {
      const start = performance.now();
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [bin, "--format", "json", "."],
        { cwd, encoding: "utf8" },
      );
      if (status !== 0 && status !== 1) throw new Error(stderr);
      return {
        found: principlesOf(JSON.parse(stdout) as Problem[]),
        ms: performance.now() - start,
        usd: 0,
      };
    });
}

/** principled --ai: the rules and a Claude review of every file. */
export const principledAi =
  (options: Model): Reviewer =>
  (sample) =>
    inTemporaryProject(sample, async (cwd) => {
      const start = performance.now();
      const config = resolveConfig({ paths: ["."] }, cwd);
      const project = openProject(config, cwd);
      const { problems } = lint(config, cwd, project);
      const review = await reviewWithAgent(project, {
        name: "claude",
        ask: askClaude(options),
      });
      return {
        found: principlesOf([...problems, ...review.problems]),
        ms: performance.now() - start,
        usd: review.usd ?? 0,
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
