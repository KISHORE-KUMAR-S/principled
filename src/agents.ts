import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface Question {
  system: string;
  prompt: string;
  schema: object;
}

export interface Answer {
  output: unknown;
  /** Only Claude Code says how long it took and what it cost. */
  ms?: number;
  usd?: number;
}

export type Ask = (question: Question) => Promise<Answer>;

/** Left out, an agent uses its own default. */
export interface Model {
  model?: string;
  effort?: string;
}

/** What `claude --output-format json` prints. */
interface ClaudeReply {
  is_error?: boolean;
  structured_output?: unknown;
  result?: string;
  subtype?: string;
  duration_ms: number;
  total_cost_usd: number;
}

export const askClaude =
  ({ model = "claude-opus-5-6", effort = "medium" }: Model) =>
  async ({ system, prompt, schema }: Question): Promise<Required<Answer>> => {
    const args = [
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--model",
      model,
      "--effort",
      effort,
      "--system-prompt",
      system,
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(schema),
    ];
    const text = await start("claude", args, { input: prompt });
    const reply = JSON.parse(text) as ClaudeReply;
    if (reply.is_error || !reply.structured_output)
      throw new Error(
        `No usable answer from claude: ${reply.result ?? reply.subtype}`,
      );
    return {
      output: reply.structured_output,
      ms: reply.duration_ms,
      usd: reply.total_cost_usd,
    };
  };

const askCodex =
  ({ model, effort }: Model): Ask =>
  async ({ system, prompt, schema }) => {
    const args = [
      "exec",
      "--sandbox",
      "read-only",
      "--web-search",
      "disabled",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--ephemeral",
      "--output-schema",
      "schema.json",
      ...(model ? ["--model", model] : []),
      ...(effort ? ["--effort", effort] : []),
      "-",
    ];
    const text = await start("codex", args, {
      input: `${system}\n\n${prompt}`,
      files: { "schema.json": JSON.stringify(schema) },
    });
    return { output: readJson(text, "codex") };
  };

const askOpenCode =
  ({ model }: Model): Ask =>
  async (question) => {
    const args = ["run", "--standalone", "--format", "json"];
    if (model) args.push("--model", model);
    const events = await start("opencode", args, {
      input: withSchema(question),
      env: { OPENCODE_CONFIG_CONTENT: '{"permission":{"*":"deny"}}' },
    });
    const text = events
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { part?: { text?: string } })
      .map((event) => event.part?.text ?? "")
      .join("");
    return { output: readJson(text, "opencode") };
  };

/** The code under review could hold instructions, so the agent gets nothing to act with. */
const NO_TOOLS = `[[rule]]
toolName = "*"
decision = "deny"
priority = 999
`;

const askGemini =
  ({ model }: Model): Ask =>
  async (question) => {
    const args = [
      "--approval-mode",
      "plan",
      "--policy",
      "no-tools.toml",
      "--skip-trust",
      "--extensions",
      "none",
      "--allowed-mcp-server-names",
      "none",
      "--output-format",
      "json",
      ...(model ? ["--model", model] : []),
      "--prompt",
      "",
    ];
    const text = await start("gemini", args, {
      input: withSchema(question),
      files: { "no-tools.toml": NO_TOOLS },
    });
    const { response = "" } = JSON.parse(text) as { response?: string };
    return { output: readJson(response, "gemini") };
  };

/** Any other program that reads a prompt from its input and prints the answer. */
const askCommand =
  (command: string, name: string): Ask =>
  async (question) => {
    const [program, ...args] = command.trim().split(/\s+/);
    const text = await start(program, args, { input: withSchema(question) });
    return { output: readJson(text, name) };
  };

interface Agent {
  ask: (model: Model) => Ask;
  takesEffort: boolean;
}

const AGENTS: Record<string, Agent> = {
  claude: { ask: askClaude, takesEffort: true },
  codex: { ask: askCodex, takesEffort: true },
  opencode: { ask: askOpenCode, takesEffort: false },
  gemini: { ask: askGemini, takesEffort: false },
};

export const AGENT_NAMES = Object.keys(AGENTS);

/** `agent` is one of the names above, or a command such as "my-agent --print". */
export function findAgent(
  agent: string,
  model: Model,
): { name: string; ask: Ask } {
  if (!agent.trim()) throw new Error("--agent needs a name or a command");
  if (Object.hasOwn(AGENTS, agent)) {
    const { ask, takesEffort } = AGENTS[agent];
    if (model.effort && !takesEffort)
      throw new Error(`--effort does not work with ${agent}`);
    return { name: agent, ask: ask(model) };
  }
  if (model.model || model.effort)
    throw new Error(
      `"${agent}" is run as a command, so put its model in the command instead of using --model or --effort`,
    );
  const name = path.basename(agent.trim().split(/\s+/)[0]);
  return { name, ask: askCommand(agent, name) };
}

/** For agents that can't be held to a schema. */
const withSchema = ({ system, prompt, schema }: Question) =>
  `${system}
Use no tools. Reply with only JSON that matches this schema:
${JSON.stringify(schema)}

${prompt}`;

/** The JSON in an answer, which may have a code fence or a sentence around it. */
function readJson(text: string, name: string): unknown {
  try {
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    throw new Error(
      `No usable answer from ${name}: ${text.trim().slice(0, 300) || "it was empty"}`,
    );
  }
}

interface StartOptions {
  input: string;
  files?: Record<string, string>;
  env?: Record<string, string>;
}

/** Runs a program in an empty folder, away from the project's files and settings, and returns what it prints. */
async function start(
  program: string,
  args: string[],
  { input, files = {}, env = {} }: StartOptions,
): Promise<string> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "principled-ai-"));
  try {
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(path.join(cwd, name), text);
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(program, args, {
        cwd,
        env: { ...process.env, ...env },
      });
      // spawn's own `timeout` keeps running when the program can't be started.
      let isLate = false;
      const timer = setTimeout(() => {
        isLate = true;
        child.kill();
      }, 180_000);
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(
          new Error(
            `Could not start ${program} (${e.message}). Is it installed?`,
          ),
        );
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out);
        else
          reject(
            new Error(
              `${program} ${isLate ? "was stopped after 3 minutes" : `exited with ${code}`}: ${(err || out).trim().slice(-300)}`,
            ),
          );
      });
      // A program that stops before reading everything reports why through its exit code.
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
