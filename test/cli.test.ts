import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Ask } from "../src/claude.ts";
import { run } from "../src/cli.ts";
import type { Problem } from "../src/types.ts";
import { project } from "./helpers.ts";

const asked: string[] = [];
const fakeAsk: Ask = ({ prompt }) => {
  asked.push(prompt);
  return Promise.resolve({
    output: {
      violations: [
        {
          principle: "srp",
          line: 1,
          name: "CartStore",
          problem: "CartStore does two jobs.",
          fix: "split it.",
        },
      ],
    },
    ms: 1,
    usd: 0.01,
  });
};
const BAD = "export class CartStore { items = []; }\n";
const cli = async (cwd: string, ...args: string[]) => {
  const output: string[] = [];
  const code = await run(args, {
    cwd,
    ask: fakeAsk,
    out: (s) => output.push(s),
    err: (s) => output.push(s),
  });
  return { code, output: output.join("\n") };
};

test("warnings pass unless --max-warnings says otherwise", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD });
  assert.equal((await cli(cwd)).code, 0);
  assert.equal((await cli(cwd, "--max-warnings", "0")).code, 1);
});

test("errors fail", async (t) => {
  const cwd = project(t, {
    "src/a.ts": BAD,
    "principled.config.json":
      '{"rules":{"encapsulation/no-exposed-state":"error"}}',
  });
  assert.equal((await cli(cwd)).code, 1);
});

test("the baseline hides known problems, even after they move, but not new ones", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD });
  assert.equal((await cli(cwd, "--save-baseline")).code, 0);
  fs.writeFileSync(path.join(cwd, "src/a.ts"), `\n\n${BAD}`);
  assert.equal((await cli(cwd, "--max-warnings", "0")).code, 0);
  fs.writeFileSync(path.join(cwd, "src/b.ts"), BAD);
  assert.equal((await cli(cwd, "--max-warnings", "0")).code, 1);
});

test("comments switch rules off", async (t) => {
  const quiet = async (text: string) =>
    (await cli(project(t, { "src/a.ts": text }), "--max-warnings", "0")).code;
  assert.equal(
    await quiet(
      "export class CartStore {\n  // principled-disable-next-line encapsulation/no-exposed-state -- legacy\n  items = [];\n}",
    ),
    0,
  );
  assert.equal(await quiet(`/* principled-disable */\n${BAD}`), 0);
  assert.equal(await quiet(`// principled-disable srp/cohesion\n${BAD}`), 1);
});

test("--init writes a config that loads, and never overwrites one", async (t) => {
  const cwd = project(t, { "src/a.ts": "export {};" });
  assert.equal((await cli(cwd, "--init")).code, 0);
  assert.equal((await cli(cwd)).code, 0);
  assert.equal((await cli(cwd, "--init")).code, 2);
});

test("mistakes exit with 2 and say why", async (t) => {
  const cwd = project(t, {
    "src/a.ts": BAD,
    "bad.json": '{"rules":{"srp/nope":"warn"}}',
    "empty/x.txt": "",
  });
  assert.match(
    (await cli(cwd, "--config", "bad.json")).output,
    /Unknown rule "srp\/nope"/,
  );
  for (const args of [
    ["--config", "bad.json"],
    ["--config", "none.json"],
    ["--format", "xml"],
    ["--max-warnings", "x"],
    ["--max-warnings", ""],
    ["missing"],
    ["empty"],
    ["--what"],
    ["--only", "x"],
    ["--only", "oop", "--save-baseline"],
  ]) {
    assert.equal((await cli(cwd, ...args)).code, 2, args.join(" "));
  }
});

test("a config value of the wrong form is refused, so that no rule is off by accident", async (t) => {
  const rule = (id: string, setting: unknown) => ({ rules: { [id]: setting } });
  const http = "abstraction/no-http-in-component";
  for (const [config, message] of [
    [null, /must be an object/],
    [[], /must be an object/],
    [{ paths: "src" }, /"paths" must be a list/],
    [{ paths: [1] }, /"paths" must be a list/],
    [{ ignore: "src" }, /"ignore" must be a list/],
    [{ ignore: ["src/**/*.gen.ts"] }, /not patterns/],
    [{ rules: null }, /"rules" must be an object/],
    [{ rules: [] }, /"rules" must be an object/],
    [rule(http, null), /severity must be one of/],
    [rule(http, ["error", 5]), /use a severity, or/],
    [rule(http, ["error", null]), /use a severity, or/],
    [rule(http, ["error", {}, 1]), /use a severity, or/],
    [rule(http, ["error", { client: ["ky"] }]), /unknown option "client"/],
    [rule(http, ["error", { clients: "fetch" }]), /"clients" must look like/],
    [rule(http, ["error", { clients: [1] }]), /"clients" must look like/],
    [rule("srp/function-size", ["warn", { maxLines: "5" }]), /must look like/],
    [rule("srp/function-size", ["warn", { maxLines: -1 }]), /must look like/],
    [rule("dip/no-new-service", ["warn", { allowIn: "" }]), /must look like/],
    [rule("dip/no-new-service", ["warn", { allowIn: "(" }]), /Invalid regular/],
    [rule("dip/isolated-folders", ["warn", { folders: "src" }]), /look like/],
    [
      rule("dip/import-boundaries", ["error", { forbid: [{ form: "a" }] }]),
      /"forbid" must look like \[\{"from":/,
    ],
  ] as const) {
    const cwd = project(t, {
      "src/a.ts": BAD,
      "principled.config.json": JSON.stringify(config),
    });
    const { code, output } = await cli(cwd);
    assert.equal(code, 2, JSON.stringify(config));
    assert.match(output, message);
  }
});

test("options of the right form are accepted", async (t) => {
  const cwd = project(t, {
    "src/a.ts": BAD,
    "principled.config.json": JSON.stringify({
      paths: ["src"],
      ignore: [],
      rules: {
        "srp/cohesion": "off",
        "srp/function-size": ["warn", { maxLines: 0 }],
        "isp/no-wide-dependency": ["warn", { minShare: 0.5 }],
        "abstraction/no-http-in-component": ["error", { clients: [] }],
        "dip/import-boundaries": ["error", { forbid: [] }],
      },
    }),
  });
  assert.equal((await cli(cwd)).code, 0);
});

test("a file that is no baseline is refused, and can be written again", async (t) => {
  for (const text of ["null", "[]", '{"a":"x"}', "x"]) {
    const cwd = project(t, {
      "src/a.ts": BAD,
      "principled.baseline.json": text,
    });
    const { code, output } = await cli(cwd);
    assert.equal(code, 2, text);
    assert.match(output, /is not a baseline/);
    assert.equal((await cli(cwd, "--save-baseline")).code, 0);
    assert.equal((await cli(cwd)).code, 0);
  }
});

test("text output reads like a linter", async (t) => {
  const { output } = await cli(project(t, { "src/a.ts": BAD }));
  assert.equal(
    output,
    [
      "",
      "src/a.ts",
      "    1:26  warning  Anyone can overwrite CartStore.items  encapsulation/no-exposed-state",
      "                   → Make it private or readonly",
      "",
      "SOLID principles",
      "     0  Single responsibility",
      "     0  Open/closed",
      "     0  Liskov substitution",
      "     0  Interface segregation",
      "     0  Dependency inversion",
      "",
      "OOP concepts",
      "     1  Encapsulation",
      "     0  Abstraction",
      "     0  Inheritance",
      "     0  Polymorphism",
      "",
      "✖ 1 problem (0 errors, 1 warning) in 1 file",
    ].join("\n"),
  );
  assert.equal(
    (await cli(project(t, { "src/a.ts": "export {};" }))).output,
    "✔ No problems in 1 file",
  );
});

test("ai output explains each rule once and gives one full line per problem", async (t) => {
  const { output } = await cli(
    project(t, { "src/a.ts": BAD, "src/b.ts": BAD }),
    "--format",
    "ai",
  );
  assert.equal(output.match(/^- encapsulation\/no-exposed-state/gm)?.length, 1);
  assert.match(
    output,
    /^src\/b\.ts:1:26 \| warn \| encapsulation\/no-exposed-state \| Anyone can overwrite CartStore\.items \| Make it private or readonly$/m,
  );
});

test("json output", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD });
  const [problem] = JSON.parse(
    (await cli(cwd, "--format", "json")).output,
  ) as Problem[];
  assert.deepEqual(
    [problem.file, problem.line, problem.rule],
    ["src/a.ts", 1, "encapsulation/no-exposed-state"],
  );
});

test("--ai adds what Claude found, in the same layout, and only runs when asked", async (t) => {
  const cwd = project(t, {
    "src/a.ts": "import { b } from './b';\nexport const a = b;",
    "src/b.ts": "export const b = 1;",
  });
  asked.length = 0;
  await cli(cwd);
  assert.equal(asked.length, 0);
  const { output } = await cli(cwd, "--ai", "src/a.ts", "src/b.ts");
  assert.equal(asked.length, 2);
  assert.ok(
    asked.some(
      (p) =>
        p.includes('path="src/b.ts" role="context"') &&
        p.includes("1| import { b }"),
    ),
  );
  assert.match(
    output,
    /1:1 {2}warning {2}CartStore does two jobs {2}srp\/claude\n\s+→ Split it/,
  );
});

test("--ai refuses to send more files than the limit", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD, "src/b.ts": BAD });
  asked.length = 0;
  assert.equal((await cli(cwd, "--ai", "--ai-max-files", "1")).code, 2);
  assert.equal((await cli(cwd, "--ai", "--ai-max-files", "x")).code, 2);
  assert.equal(asked.length, 0);
});

test("--ai respects disable comments", async (t) => {
  const cwd = project(t, {
    "src/a.ts": "export {}; // principled-disable srp/claude",
  });
  assert.match((await cli(cwd, "--ai")).output, /No problems/);
});

test("--only checks one group and shows only that group", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD });
  assert.match((await cli(cwd, "--only", "solid")).output, /No problems/);
  const { output } = await cli(cwd, "--only", "oop");
  assert.match(output, /encapsulation\/no-exposed-state/);
  assert.match(output, /OOP concepts/);
  assert.doesNotMatch(output, /SOLID principles/);
  assert.match(
    (await cli(cwd, "--ai", "--only", "oop")).output,
    /✖ 1 problem /,
  ); // Claude's srp finding is left out
});

test("summary output is a prompt that lists every problem under its file", async (t) => {
  const cwd = project(t, { "src/a.ts": BAD, "src/b.ts": BAD });
  const { output } = await cli(cwd, "--format", "summary");
  assert.match(
    output,
    /^TASK: verify, then fix .* 0 errors, 2 warnings, 2 files\.$/m,
  );
  assert.match(
    output,
    /^src\/b\.ts\n {2}L1 encapsulation\/no-exposed-state: Anyone can overwrite CartStore\.items -> Make it private or readonly$/m,
  );
  assert.match(
    (await cli(project(t, { "src/a.ts": "export {};" }), "--format", "summary"))
      .output,
    /Nothing to do/,
  );
});

const FETCHES = "export function Card() { fetch('/x'); return <p/>; }\n";

test("a directive inside a string or JSX text switches nothing off", async (t) => {
  for (const text of [
    `const help = \`\n/* principled-disable */\`;\n${FETCHES}`,
    `const help = "// principled-disable";\n${FETCHES}`,
    `export const Help = () => <p>\n// principled-disable\n</p>;\n${FETCHES}`,
  ])
    assert.equal((await cli(project(t, { "src/a.tsx": text }))).code, 1, text);
});

test("a directive in a JSX comment works", async (t) => {
  const cwd = project(t, {
    "src/a.tsx":
      "export const Card = () => <p>\n{/* principled-disable-next-line abstraction/no-http-in-component */}\n{fetch('/x')}</p>;\n",
  });
  assert.equal((await cli(cwd)).code, 0);
});

test("a file that can't be parsed fails, unless it is ignored", async (t) => {
  const files = {
    "src/a.tsx": `const s = \`oops;\n${FETCHES}`,
    "src/b.ts": BAD,
  };
  const { code, output } = await cli(project(t, files));
  assert.equal(code, 1);
  assert.match(output, /src\/a\.tsx[\s\S]*not-checked/);
  const ignored = {
    ...files,
    "principled.config.json": '{"ignore":["src/a.tsx"]}',
  };
  assert.equal((await cli(project(t, ignored))).code, 0);
});

test("a class with a missing parent doesn't stop the check", async (t) => {
  const cwd = project(t, {
    "src/a.js": "class A extends {}\nclass B extends A {}\n",
    "src/b.tsx": FETCHES,
  });
  const { code, output } = await cli(cwd);
  assert.equal(code, 1);
  assert.match(output, /src\/b\.tsx[\s\S]*no-http-in-component/);
});

test("type annotations in a .js file are no syntax error", async (t) => {
  const cwd = project(t, { "src/a.js": "export const a: number = 1;\n" });
  assert.equal((await cli(cwd)).code, 0);
});

test(
  "a file that can't be read fails",
  { skip: process.platform === "win32" || process.getuid?.() === 0 },
  async (t) => {
    const cwd = project(t, { "src/a.ts": "export {};", "src/b.ts": BAD });
    fs.chmodSync(path.join(cwd, "src/b.ts"), 0);
    const { code, output } = await cli(cwd);
    assert.equal(code, 1);
    assert.match(output, /src\/b\.ts[\s\S]*not-checked/);
  },
);

test("one file nested too deeply doesn't stop the others", async (t) => {
  for (const deep of [
    "x" + "(y".repeat(5000) + ")".repeat(5000),
    "function f(a) {" + "if (a) {\n".repeat(3000) + "}\n".repeat(3000) + "}",
    "const s = " + Array(6000).fill("'a'").join("+"),
  ]) {
    const cwd = project(t, { "src/deep.ts": deep, "src/a.tsx": FETCHES });
    const { code, output } = await cli(cwd);
    assert.equal(code, 1);
    assert.match(output, /src\/deep\.ts[\s\S]*not-checked/);
    assert.match(output, /src\/a\.tsx[\s\S]*no-http-in-component/);
  }
});

test("says how many files it skipped, and lists them", async (t) => {
  const cwd = project(t, {
    "src/a.ts": "export const a = 1;",
    "src/gen.ts": "// @generated\nexport const b = 1;",
  });
  const checked = await cli(cwd);
  assert.equal(checked.code, 0);
  assert.match(checked.output, /Skipped 1 generated or copied file\. List/);
  assert.equal((await cli(cwd, "--skipped")).output.trim(), "src/gen.ts");
});

test("does not pass when every file is skipped", async (t) => {
  const { code, output } = await cli(
    project(t, { "src/gen.ts": "// @generated\nexport const b = 1;" }),
  );
  assert.equal(code, 2);
  assert.match(output, /every file is generated or copied/);
});

test("explains what to do when a project needs too much memory", (t) => {
  const cwd = project(
    t,
    Object.fromEntries(
      Array.from({ length: 150 }, (_, i) => [
        `src/f${i}.ts`,
        `export {};\n${"f(a,b,c);\n".repeat(4000)}`,
      ]),
    ),
  );
  const bin = new URL(
    `../src/bin${path.extname(import.meta.url)}`,
    import.meta.url,
  );
  const { status, stderr } = spawnSync(
    process.execPath,
    ["--max-old-space-size=400", fileURLToPath(bin)],
    { cwd, encoding: "utf8" },
  );
  assert.equal(status, 2, stderr);
  assert.match(stderr, /needs more memory[\s\S]*--max-old-space-size=1024/);
});
