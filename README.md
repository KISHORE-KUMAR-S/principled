# principled

A command-line linter for the **SOLID principles** and the **four pillars of OOP**. Works like ESLint: run it, get the file, line and reason, and fail the build if you want to.

Supports **Angular**, **React** and **Next.js** on the frontend and **Node.js** (Express, Fastify, Koa, NestJS or plain) on the backend, in TypeScript or JavaScript.

### Supported versions

| Framework | Tested versions               | Newest one tested |
| --------- | ----------------------------- | ----------------- |
| Angular   | 12 to 22                      | 22.3.4            |
| React     | 16 to 19                      | 19.3.1            |
| Next.js   | 12 to 16 (App Router from 13) | 16.5.3            |
| NestJS    | 8 to 12                       | 12.7.6            |
| Express   | 4 and 5                       | 5.3.0             |
| Fastify   | 4 and 5                       | 5.12.10           |
| Koa       | 2 and 3                       | 3.3.1             |

These were the newest stable releases on 2026-12-29. For each major version, a small app with planted problems was checked against the real packages: principled found all of them and didn't flag the correct code next to them. That covers the common ways to write each framework, not every feature. Other versions may work too, because principled reads your source code and doesn't run the framework.

principled itself runs on **Node.js 20 or newer**. Its tests pass on 20, 22, 24 and 26.

It finds warning signs. It can't prove that a design is good, so treat a clean run as a start, not a verdict.

## Use it

```sh
npm install --save-dev principled
npx principled --init      # optional: writes principled.config.json
npx principled
```

It brings its own copy of TypeScript 6.0 to read your code with, so your project can use any TypeScript version, including 7, or none. Syntax newer than 6.0 may not be understood yet.

To use a version that isn't on npm, make a package file here and add that to your project:

```sh
cd /path/to/principled && npm install     # also builds dist/
npm pack --pack-destination /path/to/your-project/tools
cd /path/to/your-project
npm install --save-dev ./tools/principled-0.2.0.tgz
```

Commit the file in `tools/`, so your team and CI can install it too. For a new version, raise `version` in this project's `package.json` first, because npm remembers the contents of each version.

If a Dockerfile copies only `package*.json` before `npm install`, also copy the package file, or the build fails:

```dockerfile
COPY package*.json ./
COPY tools ./tools
RUN npm install
```

Then add the commands to `package.json`:

```json
"scripts": {
  "solid": "principled --only solid",
  "oop": "principled --only oop",
  "summary": "principled --format summary"
}
```

| Command                        | What it does                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `principled src/app`           | Checks one folder                                                                               |
| `principled src/app/user.ts`   | Checks one file. It misses problems that need other files, such as a class changed from outside |
| `principled --rules`           | Lists the rules                                                                                 |
| `principled --save-baseline`   | Accepts today's problems, so later runs show only new ones                                      |
| `principled --max-warnings 0`  | Fails on warnings too                                                                           |
| `principled --only solid`      | Checks the SOLID principles only. `--only oop` checks the OOP concepts only                     |
| `principled --format summary`  | A short "caveman" prompt for an AI agent: verify each problem, then fix the real ones           |
| `principled --ai src/app/cart` | Also has an AI agent review each file (see below)                                               |
| `principled --format ai`       | Output to give to any AI agent: how to act, the rules, one line per problem                     |
| `principled --format json`     | Output for other tools                                                                          |

Exit codes: `0` passed, `1` problems found, `2` could not run.

In a repository with several apps, run it once in each app's folder, so it picks up that app's `tsconfig.json`.

With `npm run`, add `-s` when you copy or pipe the prompt, so npm's own lines stay out: `npm run -s summary`.

### Review with an AI agent

`--ai` adds a review by an AI agent to the rules. It is off by default because it sends your code to that agent: each file, plus the project files it imports. Claude is the default; choose another with `--agent`:

| Command                                               | Who reviews                                                                |
| ----------------------------------------------------- | -------------------------------------------------------------------------- |
| `principled --ai src/cart`                            | Claude, through [Claude Code](https://claude.com/claude-code)              |
| `principled --ai --agent codex src/cart`              | [Codex](https://github.com/openai/codex)                                   |
| `principled --ai --agent opencode src/cart`           | [OpenCode](https://opencode.ai), with any model it supports                |
| `principled --ai --agent gemini src/cart`             | [Gemini CLI](https://github.com/google-gemini/gemini-cli)                  |
| `principled --ai --agent "my-agent --print" src/cart` | Any other command that reads a prompt from its input and prints the answer |

- The agent has to be installed and signed in. Each file is one request, on your own plan or credit. More than 20 files are refused unless you raise `--ai-max-files`.
- `--model` works with the four named agents, for example `--agent opencode --model provider/model`. `--effort` works with Claude and Codex. For your own command, put these in the command itself.
- The four named agents run in an empty folder and can't change files or search the web. Claude, OpenCode and Gemini get no tools at all; Codex runs in its read-only sandbox, so it can still read files on your computer. For your own command, that is up to you: the code under review can contain text that tries to instruct an agent.
- The findings are warnings named `<principle>/<agent>`, such as `srp/codex`. Answers can differ between runs. The [benchmark](#benchmark-against-claude) was only run with Claude, so there are no accuracy numbers for the others.

## The principles it checks

Each rule starts with the short name of the principle it belongs to, for example `srp/class-size`.

### SOLID principles

`--only solid` checks these five.

| Principle                 | Short name | What it means                                                   | Sign that it's broken                                           | Usual fix                          |
| ------------------------- | ---------- | --------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------- |
| **S**ingle responsibility | `srp`      | A class or function has one reason to change                    | One class validates an order, saves it and e-mails the customer | Give each job its own class        |
| **O**pen/closed           | `ocp`      | You can add a new kind of thing without editing code that works | Each new payment type means another `else if`                   | A lookup, or one class per kind    |
| **L**iskov substitution   | `lsp`      | A subclass works wherever its base class does                   | `Penguin extends Bird`, and `fly()` throws                      | Move `fly()` out of the base class |
| **I**nterface segregation | `isp`      | Nobody depends on methods they don't use                        | A class leaves half of an interface's methods empty             | Split the interface                |
| **D**ependency inversion  | `dip`      | Business code depends on a role, not on one technology          | `new SmtpMailer()` inside `OrderService`                        | Pass in a `Mailer`                 |

### OOP concepts

`--only oop` checks these four.

| Concept       | Short name      | What it means                                 | Sign that it's broken                                        | Usual fix                            |
| ------------- | --------------- | --------------------------------------------- | ------------------------------------------------------------ | ------------------------------------ |
| Encapsulation | `encapsulation` | An object protects its own data               | Any code can set `account.balance`                           | Make it private and add `withdraw()` |
| Abstraction   | `abstraction`   | Callers see what something does, not how      | A component sends its own HTTP requests                      | Move the request into a service      |
| Inheritance   | `inheritance`   | A subclass really is a kind of its base class | `Order extends Logger`, only to call `log()`                 | Keep a `Logger` in a private field   |
| Polymorphism  | `polymorphism`  | Each type brings its own behaviour            | `if (x instanceof Circle) … else if (x instanceof Square) …` | Give each class its own `area()`     |

## Rules

| Rule                                   | Default | What it checks                                                                              |
| -------------------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `srp/class-size`                       | warn    | A class stays under a line and method limit                                                 |
| `srp/cohesion`                         | warn    | The methods of a class work on shared state (the template counts as a user of it)           |
| `srp/component-size`                   | warn    | A React function component stays under a line and useState limit                            |
| `srp/function-size`                    | warn    | A method or function stays under a line limit (100 unless you set `maxLines`)               |
| `srp/max-dependencies`                 | warn    | A class is given few dependencies, by constructor or inject()                               |
| `srp/mixed-io`                         | warn    | One class does not use several outside systems (files, database, e-mail, …) itself          |
| `srp/mixed-jobs`                       | warn    | One class or function does not store, validate, calculate, present and notify all by itself |
| `srp/no-hidden-effect`                 | warn    | A function named after an answer (calculate…, is…, format…) does not also save or send      |
| `srp/no-query-in-route`                | warn    | An HTTP route does not also write the SQL and apply the rules                               |
| `ocp/no-copied-branch`                 | warn    | The same block is not copied for every item                                                 |
| `ocp/no-filter-chain`                  | warn    | Optional filters are a list of tests, not one `if` each                                     |
| `ocp/no-mode-flags`                    | warn    | A component does not take one yes/no input for every place it is used in                    |
| `ocp/no-repeated-kind-check`           | warn    | Several functions do not each test the same kind                                            |
| `ocp/no-scattered-switch`              | warn    | The same set of cases is not switched on in many places                                     |
| `ocp/no-type-chain`                    | warn    | Behaviour for each kind of thing is not one long if/else or switch on its name              |
| `lsp/call-super-hook`                  | error   | An overridden Angular lifecycle hook calls the inherited one                                |
| `lsp/no-changed-argument`              | warn    | One implementation does not change its argument when the others leave it alone              |
| `lsp/no-dropped-prop`                  | warn    | A component that stands in for an HTML element passes on the props it takes out             |
| `lsp/no-narrowed-argument`             | warn    | An implementation accepts everything its contract promises to accept                        |
| `lsp/no-refused-override`              | error   | A subclass does not switch off a method it inherits                                         |
| `lsp/no-stricter-override`             | warn    | An overriding method accepts everything the inherited one accepts                           |
| `lsp/no-surprising-override`           | warn    | An overriding method does not also change inherited state that the original leaves alone    |
| `isp/max-interface-methods`            | warn    | An interface asks for few methods (data fields are not counted)                             |
| `isp/max-props`                        | warn    | A React component asks for few props (inherited HTML props are not counted)                 |
| `isp/no-empty-implementation`          | warn    | A class can really do everything its interfaces ask for                                     |
| `isp/no-filler-object`                 | warn    | Callers do not make up empty values to satisfy a type that asks for too much                |
| `isp/no-wide-dependency`               | warn    | A function does not ask for a large interface to use a small part of it                     |
| `dip/import-boundaries`                | error   | One folder does not import from another (does nothing until you set `forbid`)               |
| `dip/isolated-folders`                 | warn    | Features side by side do not import from each other (does nothing until you set `folders`)  |
| `dip/no-concrete-dependency`           | warn    | Code asks for a role (Mailer), not for one technology behind it (SmtpMailer)                |
| `dip/no-infrastructure-import`         | warn    | Business code is given its outside systems, it does not import a ready-made one             |
| `dip/no-new-service`                   | warn    | A class is given its services, it does not create them                                      |
| `dip/no-vendor-contract`               | warn    | The project's own contracts do not mention a vendor's types                                 |
| `encapsulation/no-bypassed-check`      | warn    | A field that a method checks before writing is not also writable from outside               |
| `encapsulation/no-changed-input`       | warn    | A component does not change the objects and arrays its parent gave it                       |
| `encapsulation/no-exposed-state`       | warn    | Other classes can't change a service's state directly                                       |
| `encapsulation/no-global-element`      | warn    | A component does not look up its own elements by a page-wide id                             |
| `encapsulation/no-leaked-collection`   | warn    | A private array, Map or Set is not handed out for others to change                          |
| `encapsulation/no-outside-write`       | warn    | Code outside a class does not change that class's fields                                    |
| `encapsulation/no-private-access`      | warn    | Code does not reach another object's private members through ['name'] or `as any`           |
| `encapsulation/no-remote-control`      | warn    | The rules for changing an object live in that object, not in a service that sets its fields |
| `abstraction/no-db-in-route`           | error   | HTTP routes (Next.js, Express, Fastify, Koa, NestJS) go through a service, not the database |
| `abstraction/no-exposed-steps`         | warn    | Callers do not have to run every low-level step of a helper in the right order              |
| `abstraction/no-http-in-component`     | error   | UI components do not send HTTP requests themselves (async Server Components may)            |
| `abstraction/no-leaked-response`       | warn    | Data access does not hand its library's raw response to the rest of the app                 |
| `abstraction/no-magic-index`           | warn    | UI code reads named fields, not row[3]                                                      |
| `abstraction/no-repeated-parsing`      | warn    | Only one place knows how a value is packed into a string                                    |
| `inheritance/max-depth`                | warn    | Inheritance chains stay short (library classes are not counted)                             |
| `inheritance/no-built-in-extends`      | warn    | A class holds a collection instead of extending Array, Map or Set                           |
| `inheritance/no-component-inheritance` | warn    | React components are combined, not extended from each other                                 |
| `inheritance/no-extends-for-fields`    | warn    | An interface does not extend another thing only to copy its fields                          |
| `inheritance/no-extends-for-reuse`     | warn    | A class does not extend a helper only to use its methods                                    |
| `inheritance/no-fragile-override`      | warn    | Two overrides do not both count the same thing when one inherited method calls the other    |
| `polymorphism/no-instanceof-chain`     | warn    | Behaviour is chosen by overriding, not by testing classes one by one                        |

## Configure

`principled.config.json`:

```json
{
  "paths": ["src"],
  "ignore": ["src/generated"],
  "rules": {
    "srp/class-size": ["error", { "maxLines": 300 }],
    "srp/cohesion": "off",
    "dip/import-boundaries": [
      "error",
      {
        "forbid": [{ "from": "src/app/shared", "to": "src/app/features" }]
      }
    ],
    "dip/isolated-folders": ["warn", { "folders": ["src/app/features"] }]
  }
}
```

`forbid` stops one folder importing from another. `folders` stops the folders inside each one importing from each other.

`paths` and `ignore` take files and folders, not patterns such as `src/**`. A value of the wrong form stops the run with exit code 2, so that no rule is off by accident.

These files are not checked: `node_modules` and build folders, tests (`*.test.*`, `*.spec.*`, `*.e2e.*`, and longer endings such as `*.e2e-spec.*`), Storybook stories, bundled or minified code, and files marked `@generated` or `DO NOT EDIT` at the top. `--skipped` lists the generated and copied ones.

To accept one case in the code, say why:

```ts
// principled-disable-next-line dip/no-new-service -- created per upload
const socket = new SocketService();
```

`/* principled-disable */` covers a whole file.

## Block builds

Errors fail the command (exit code `1`), warnings don't. Only rules that check a plain fact are errors, such as a component that calls `fetch` itself. Rules that need judgement are warnings, because they are sometimes wrong.

To start in an existing project, accept today's problems once and commit the file:

```sh
npx principled --save-baseline     # writes principled.baseline.json
```

From then on, only new errors fail:

```yaml
# GitHub Actions
- run: npm ci
- run: npx principled
```

- Save the baseline again after you fix old problems. Until then, a fixed problem could come back unnoticed.
- To block on one more rule, set it to `"error"` in `principled.config.json`. To stop a rule from blocking, set it to `"warn"`.
- If a finding is wrong, add a comment with the reason: `// principled-disable-next-line <rule> -- <reason>`.
- `--max-warnings 0` also blocks on new warnings. That includes false alarms, so try it for a while first.
- Don't use `--ai` to block: its answers can change between runs.

## Limits

- Sizes and counts are limits you choose, not facts about good design.
- Template use is matched by name, so a name that also appears as plain text in the template counts as used.
- `no-db-in-route` knows common database packages and connections exported as a variable. It doesn't follow a connection returned from a function.
- `lsp/no-refused-override` skips folders named `test`, `tests`, `e2e` and `fixtures`, where stand-ins switch methods off on purpose.
- The baseline remembers that a problem exists, not its size: a class already listed as too long can grow without a new warning.

## Benchmark against Claude

Both benchmarks call Claude through the Claude Code CLI with your own sign-in, so they use your plan or credit.

### Small samples with a known answer

`tune` (146 samples, in `benchmark/samples.ts` and `learned.json`) is for improving the rules. `held-out` (47 samples: 27 with a design problem, 20 clean) is only for scoring. Once a held-out sample has been used to improve a rule, move the set to `learned.json` and write a new one.

```sh
npm run benchmark -- --reviewer principled           # free, no Claude
npm run benchmark -- --reviewer principled@0.1.0,principled@0.2.0   # versions from npm, also free
npm run benchmark -- --reviewer claude-opus-5-6,claude-haiku-5-5
npm run benchmark -- --split tune --cases            # shows each wrong answer
```

Every published version of principled against the Claude models, on the held-out samples. One run each, on 2026-12-29, with medium effort for Claude:

|                                        | Problems found | False alarms | Time per sample | Cost per 100 samples |
| -------------------------------------- | -------------- | ------------ | --------------- | -------------------- |
| principled 0.1.0                       | 17/27 (63%)    | 0/20         | under 1 s       | free                 |
| principled 0.1.1                       | 17/27 (63%)    | 0/20         | under 1 s       | free                 |
| principled 0.1.2                       | 17/27 (63%)    | 0/20         | under 1 s       | free                 |
| principled 0.1.3                       | 17/27 (63%)    | 0/20         | under 1 s       | free                 |
| principled 0.2.0                       | 17/27 (63%)    | 0/20         | under 1 s       | free                 |
| principled 0.2.0, `--ai` with Opus 5.6 | 25/27 (93%)    | 0/20         | 4.0 s           | $2.57                |
| Claude Haiku 5.5                       | 18/27 (67%)    | 0/20         | 2.8 s           | $0.07                |
| Claude Sonnet 5.6                      | 23/27 (85%)    | 0/20         | 1.9 s           | $0.73                |
| Claude Opus 5.6                        | 26/27 (96%)    | 0/20         | 1.7 s           | $1.36                |

- **The score hasn't changed since 0.1.0.** Later versions gave fewer false alarms on real code, which these small samples don't show. [The 100 projects](#100-popular-open-source-projects) do.
- Before 0.1.0, the first 29 rules found 9 of 27.
- Claude's answers vary: another run of Opus on the same samples found 25. The costs are at API prices; with a Claude plan, it counts towards your usage.
- `--ai` costs more than Claude alone because it makes one request per file, and most samples have two files: 87 requests instead of 47. Each request costs about the same.
- Claude Fable 5.2 wasn't tested, because it needs extra usage credits.
- On the `tune` set the rules find 84 of 86 with no false alarms, but they were written from those samples, so that number says little.

### Real projects

```sh
npm run benchmark:projects             # free: uses the saved answers
npm run benchmark:projects -- --ask    # sends files without a saved answer to Claude, twice each
```

List your projects in `benchmark/projects.local.json` as `{ "my-app": "/path/to/my-app" }`. It takes 6 files of at least 40 lines from each, always the same ones, chosen without looking at the findings. Real code has no answer key, so this measures agreement: Claude reviews every file twice, and is also compared with itself. The paths and answers stay out of git.

Results on 11 projects (1,818 files, 66 of them compared). The rules ran on 2026-12-29, Claude's saved answers are from 2026-12-28:

|                            | Finds what Claude finds |
| -------------------------- | ----------------------- |
| principled, first 29 rules | 48%                     |
| principled, all rules      | 48%                     |
| Claude, second review      | 90%                     |

Of the 10 findings from the rules, 2 were in neither review by Claude. The answers cost $8.10 at API prices.

### What this means

- The newer rules nearly doubled the score on the small samples, but made no difference on these 66 real files. What is left there depends on meaning, such as a small dashboard component that also signs people in.
- The rules are not equal to Claude: they miss about a third of the small samples and half of what Claude finds in real code.
- `--ai` with Claude closes that gap. Other agents weren't measured.
- The samples are short and written by Claude, which favours Claude. The real-code set is small, so read its percentages as rough.

### 100 popular open-source projects

This shows how the rules behave on code they weren't written for. It says nothing about which project is better: findings are warning signs, not bugs, and they weren't checked one by one, so some are false alarms.

These are the 100 most-starred TypeScript and JavaScript projects on GitHub, leaving out archived ones and those with fewer than 20 source files. Each was checked on 2026-12-29 with principled 0.2.0 from npm and the default settings.

|                          |                                                         |
| ------------------------ | ------------------------------------------------------- |
| Finished                 | 96 of 100                                               |
| Source files in those 96 | 309,079                                                 |
| Errors                   | 9,475, of which 9,161 are files that couldn't be parsed |
| Warnings                 | 47,395, of which 18,174 are from `srp/function-size`    |
| Projects without errors  | 45                                                      |
| Did not finish           | 4, all out of memory                                    |

- An earlier version, from before 0.1.2, was run on the same projects. On the 95 that finished both times, warnings went from 57,213 to 46,430 (19% fewer) and errors from 9,548 to 9,475. The projects changed a little in between.
- Claude compared the errors of both runs. The ones that disappeared were false alarms, in test files or minified code, or in code that the project itself had moved. No real problem was found that 0.2.0 newly misses.
- Of the 9,161 files that couldn't be parsed, 5,166 are in Node.js and 3,553 in webpack. Nearly all of those are test files for V8 and for webpack's parser, which use special or deliberately broken syntax. Another 323 are in React, which is written in Flow; principled reads TypeScript and JavaScript only.
- The other errors are 154 of `lsp/no-refused-override`, 153 of `abstraction/no-http-in-component` and 7 of `abstraction/no-db-in-route`.
- Warnings are wrong more often than errors. In samples from other projects that Claude read, about 1 in 5 from `ocp/no-type-chain` and 1 in 10 from `dip/no-new-service` looked wrong. For `srp/function-size` it was about 1 in 6, in a sample from the earlier run.
- Very large projects can run out of memory. principled then stops with exit code 2 and says what to do. Checking one app or package at a time needs less.
- The projects' own dependencies weren't installed. With them, results can differ a little.
- Up to two projects ran at the same time, so the times are rough.

**Version by version.** Every version was also run on identical code: the 37 of these projects with 100 to 1,000 source files (15,693 files in all).

| Version | Errors | Warnings | Change in warnings | What changed most                                                                                                |
| ------- | -----: | -------: | -----------------: | ---------------------------------------------------------------------------------------------------------------- |
| 0.1.0   |    162 |    9,385 |                  – | First release                                                                                                    |
| 0.1.1   |    178 |    6,657 |               −29% | `srp/function-size` allows 100 lines (4,631 → 1,991). Files that can't be parsed are now reported as errors (24) |
| 0.1.2   |    173 |    6,657 |                 0% | 5 fewer errors, from `lsp/no-refused-override` and `abstraction/no-http-in-component`                            |
| 0.1.3   |    173 |    5,609 |               −16% | `ocp/no-type-chain` (1,394 → 1,117) and `dip/no-new-service` (413 → 170)                                         |
| 0.2.0   |    173 |    5,437 |                −3% | `ocp/no-type-chain` (1,117 → 986) and `dip/no-new-service` (170 → 143)                                           |

From 0.1.0 to 0.2.0 that is 42% fewer warnings. The drop comes from a higher limit and from skipping common false alarms; the warnings that disappeared weren't checked one by one here.

Results for all 100 projects, most stars first. Errors and time are for 0.2.0; warnings are shown for each version. 37 projects were checked with every version on identical code. For the others, `~` marks an earlier run with nearly the same code as 0.1.1, on a slightly older copy of the project, and – means not run or not finished.

|   # | Project                                                                                     | Source files | Errors | Warnings 0.1.0 |  0.1.1 | 0.1.2 | 0.1.3 | 0.2.0 | Time                  |
| --: | ------------------------------------------------------------------------------------------- | -----------: | -----: | -------------: | -----: | ----: | ----: | ----: | --------------------- |
|   1 | [morluto/rea](https://github.com/morluto/rea)                                               |        5,364 |      1 |              – | ~2,195 |     – |     – | 1,938 | 41 s                  |
|   2 | [freeCodeCamp/freeCodeCamp](https://github.com/freeCodeCamp/freeCodeCamp)                   |          808 |      6 |            135 |     95 |    95 |    90 |    88 | 16 s                  |
|   3 | [openclaw/openclaw](https://github.com/openclaw/openclaw)                                   |       34,739 |      – |              – |      – |     – |     – |     – | Out of memory at 4 GB |
|   4 | [affaan-m/ECC](https://github.com/affaan-m/ECC)                                             |          638 |      0 |            460 |    299 |   299 |   211 |   204 | 27 s                  |
|   5 | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)             |        5,474 |      1 |              – | ~1,794 |     – |     – | 1,480 | 37 s                  |
|   6 | [react/react](https://github.com/react/react)                                               |        1,955 |    323 |              – |   ~699 |     – |     – |   636 | 12 s                  |
|   7 | [firecrawl/firecrawl](https://github.com/firecrawl/firecrawl)                               |          288 |      0 |            276 |    180 |   180 |   167 |   165 | 3 s                   |
|   8 | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)                       |           30 |      0 |              – |    ~23 |     – |     – |    16 | 1 s                   |
|   9 | [stablyai/orca](https://github.com/stablyai/orca)                                           |       44,090 |      – |              – |      – |     – |     – |     – | Out of memory at 4 GB |
|  10 | [n8n-io/n8n](https://github.com/n8n-io/n8n)                                                 |       17,945 |      3 |              – | ~5,128 |     – |     – | 4,721 | 109 s                 |
|  11 | [vuejs/vue](https://github.com/vuejs/vue)                                                   |          264 |      0 |             87 |     52 |    52 |    45 |    37 | 2 s                   |
|  12 | [trekhleb/javascript-algorithms](https://github.com/trekhleb/javascript-algorithms)         |          182 |      1 |             20 |      2 |     2 |     2 |     2 | 1 s                   |
|  13 | [microsoft/vscode](https://github.com/microsoft/vscode)                                     |       11,299 |      – |              – |      – |     – |     – |     – | Out of memory at 4 GB |
|  14 | [CyC2018/CS-Notes](https://github.com/CyC2018/CS-Notes)                                     |          203 |      0 |              2 |      2 |     2 |     2 |     2 | 2 s                   |
|  15 | [twbs/bootstrap](https://github.com/twbs/bootstrap)                                         |           88 |      0 |              – |    ~23 |     – |     – |    23 | 2 s                   |
|  16 | [anthropics/claude-code](https://github.com/anthropics/claude-code)                         |        3,322 |      0 |              – |    ~20 |     – |     – |    19 | 3 s                   |
|  17 | [airbnb/javascript](https://github.com/airbnb/javascript)                                   |           28 |      0 |              – |     ~0 |     – |     – |     0 | 2 s                   |
|  18 | [iptv-org/iptv](https://github.com/iptv-org/iptv)                                           |           55 |      0 |              – |    ~29 |     – |     – |    29 | 1 s                   |
|  19 | [garrytan/gstack](https://github.com/garrytan/gstack)                                       |        1,291 |      0 |              – |   ~919 |     – |     – |   675 | 34 s                  |
|  20 | [yangshun/tech-interview-handbook](https://github.com/yangshun/tech-interview-handbook)     |          346 |      2 |             28 |     17 |    17 |    16 |    16 | 3 s                   |
|  21 | [vercel/next.js](https://github.com/vercel/next.js)                                         |       22,892 |     12 |              – | ~2,041 |     – |     – |   986 | 33 s                  |
|  22 | [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw)                           |          650 |      3 |            482 |    280 |   280 |   268 |   266 | 17 s                  |
|  23 | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill)                             |          714 |      0 |            498 |    358 |   358 |   330 |   320 | 17 s                  |
|  24 | [shadcn-ui/ui](https://github.com/shadcn-ui/ui)                                             |        4,326 |      1 |              – |   ~193 |     – |     – |   177 | 13 s                  |
|  25 | [earendil-works/pi](https://github.com/earendil-works/pi)                                   |        4,885 |      3 |              – | ~1,414 |     – |     – | 1,127 | 29 s                  |
|  26 | [Chalarangelo/30-seconds-of-code](https://github.com/Chalarangelo/30-seconds-of-code)       |           90 |      0 |              – |     ~8 |     – |     – |     6 | 2 s                   |
|  27 | [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents)             |          177 |      0 |            102 |     67 |    67 |    51 |    46 | 3 s                   |
|  28 | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills)                       |           38 |      0 |              – |     ~6 |     – |     – |     6 | 1 s                   |
|  29 | [paperclipai/paperclip](https://github.com/paperclipai/paperclip)                           |        8,975 |      – |              – |      – |     – |     – |     – | Out of memory at 4 GB |
|  30 | [immich-app/immich](https://github.com/immich-app/immich)                                   |          884 |      1 |            366 |    298 |   298 |   258 |   257 | 6 s                   |
|  31 | [thedotmack/claude-mem](https://github.com/thedotmack/claude-mem)                           |        1,921 |      1 |              – | ~1,343 |     – |     – |   755 | 24 s                  |
|  32 | [mrdoob/three.js](https://github.com/mrdoob/three.js)                                       |        1,756 |      3 |              – | ~1,204 |     – |     – | 1,107 | 31 s                  |
|  33 | [nodejs/node](https://github.com/nodejs/node)                                               |       24,463 |  5,168 |              – | ~1,427 |     – |     – | 1,261 | 98 s                  |
|  34 | [supabase/supabase](https://github.com/supabase/supabase)                                   |        7,776 |     17 |              – |   ~739 |     – |     – |   669 | 28 s                  |
|  35 | [pingdotgg/t3code](https://github.com/pingdotgg/t3code)                                     |        6,874 |      6 |              – | ~1,896 |     – |     – | 1,719 | 59 s                  |
|  36 | [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)                         |        3,604 |      0 |              – |      – |     – |     – |   965 | 26 s                  |
|  37 | [tt-a1i/archify](https://github.com/tt-a1i/archify)                                         |          675 |      0 |            837 |    603 |   603 |   440 |   419 | 18 s                  |
|  38 | [nexu-io/open-design](https://github.com/nexu-io/open-design)                               |        2,422 |     57 |              – | ~1,394 |     – |     – | 1,143 | 22 s                  |
|  39 | [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli)                     |        1,265 |      1 |              – |   ~777 |     – |     – |   655 | 12 s                  |
|  40 | [axios/axios](https://github.com/axios/axios)                                               |          115 |      0 |             30 |     17 |    17 |    15 |    15 | 2 s                   |
|  41 | [microsoft/playwright](https://github.com/microsoft/playwright)                             |          956 |     20 |            822 |    680 |   680 |   581 |   552 | 13 s                  |
|  42 | [react/create-react-app](https://github.com/react/create-react-app)                         |          202 |     20 |             45 |     30 |    30 |    28 |    25 | 3 s                   |
|  43 | [Ebony-Vinyl/dsh-our-free-model](https://github.com/Ebony-Vinyl/dsh-our-free-model)         |        1,388 |      3 |              – | ~1,046 |     – |     – |   727 | 25 s                  |
|  44 | [angular/angular](https://github.com/angular/angular)                                       |        6,235 |     71 |              – |   ~127 |     – |     – |    21 | 5 s                   |
|  45 | [OpenCut-app/editor](https://github.com/OpenCut-app/editor)                                 |           65 |      0 |              – |     ~1 |     – |     – |     0 | 1 s                   |
|  46 | [ant-design/ant-design](https://github.com/ant-design/ant-design)                           |        2,216 |      7 |              – |   ~177 |     – |     – |    86 | 5 s                   |
|  47 | [Stirling-Tools/Stirling-PDF](https://github.com/Stirling-Tools/Stirling-PDF)               |        3,335 |     10 |              – |   ~694 |     – |     – |   654 | 17 s                  |
|  48 | [mui/material-ui](https://github.com/mui/material-ui)                                       |       27,543 |      3 |              – |   ~277 |     – |     – |   249 | 24 s                  |
|  49 | [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss)                     |          195 |      0 |            162 |    116 |   116 |   111 |   109 | 4 s                   |
|  50 | [KnowifyLab/Understand-Anything](https://github.com/KnowifyLab/Understand-Anything)         |          307 |      7 |            221 |    162 |   162 |   143 |   140 | 4 s                   |
|  51 | [cheaper-inference/OmniRoute](https://github.com/cheaper-inference/OmniRoute)               |        9,213 |     11 |              – | ~1,989 |     – |     – | 1,852 | 45 s                  |
|  52 | [microsoft/Web-Dev-For-Beginners](https://github.com/microsoft/Web-Dev-For-Beginners)       |           30 |      0 |              – |     ~4 |     – |     – |     2 | 1 s                   |
|  53 | [OpenHands/OpenHands](https://github.com/OpenHands/OpenHands)                               |        1,700 |      1 |              – |   ~258 |     – |     – |   238 | 9 s                   |
|  54 | [koala73/worldmonitor](https://github.com/koala73/worldmonitor)                             |        4,169 |      0 |              – | ~1,689 |     – |     – | 1,539 | 40 s                  |
|  55 | [louislam/uptime-kuma](https://github.com/louislam/uptime-kuma)                             |          519 |      1 |            323 |    280 |   280 |   154 |   147 | 3 s                   |
|  56 | [puppeteer/puppeteer](https://github.com/puppeteer/puppeteer)                               |          351 |     51 |            203 |    151 |   151 |   133 |   132 | 4 s                   |
|  57 | [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers)             |          123 |      0 |             82 |     47 |    47 |    42 |    40 | 2 s                   |
|  58 | [storybookjs/storybook](https://github.com/storybookjs/storybook)                           |        3,653 |      2 |              – |   ~523 |     – |     – |   406 | 12 s                  |
|  59 | [mermaid-js/mermaid](https://github.com/mermaid-js/mermaid)                                 |        3,681 |      0 |              – |   ~445 |     – |     – |   394 | 16 s                  |
|  60 | [career-ops-hq/career-ops](https://github.com/career-ops-hq/career-ops)                     |        1,327 |      0 |              – |   ~473 |     – |     – |   415 | 13 s                  |
|  61 | [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill)       |           20 |      0 |              – |    ~38 |     – |     – |    27 | 2 s                   |
|  62 | [sveltejs/svelte](https://github.com/sveltejs/svelte)                                       |        4,181 |      0 |              – |   ~271 |     – |     – |   242 | 5 s                   |
|  63 | [ChatGPTNextWeb/NextChat](https://github.com/ChatGPTNextWeb/NextChat)                       |          149 |      5 |             82 |     59 |    59 |    56 |    56 | 2 s                   |
|  64 | [lobehub/lobehub](https://github.com/lobehub/lobehub)                                       |       18,710 |      6 |              – | ~4,280 |     – |     – | 3,523 | 96 s                  |
|  65 | [ruvnet/ruflo](https://github.com/ruvnet/ruflo)                                             |        3,189 |      0 |              – | ~1,508 |     – |     – | 1,226 | 26 s                  |
|  66 | [vitejs/vite](https://github.com/vitejs/vite)                                               |        1,131 |      0 |              – |   ~160 |     – |     – |   132 | 4 s                   |
|  67 | [toeverything/AFFiNE](https://github.com/toeverything/AFFiNE)                               |        6,254 |      8 |              – | ~1,580 |     – |     – | 1,145 | 28 s                  |
|  68 | [remotion-dev/remotion](https://github.com/remotion-dev/remotion)                           |        9,706 |      2 |              – | ~2,341 |     – |     – | 1,369 | 65 s                  |
|  69 | [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)                         |          512 |      0 |          1,056 |    784 |   784 |   665 |   650 | 13 s                  |
|  70 | [hoppscotch/hoppscotch](https://github.com/hoppscotch/hoppscotch)                           |          878 |      0 |            496 |    348 |   348 |   293 |   285 | 7 s                   |
|  71 | [coder/code-server](https://github.com/coder/code-server)                                   |           44 |      0 |              – |     ~9 |     – |     – |     9 | 1 s                   |
|  72 | [anuraghazra/github-readme-stats](https://github.com/anuraghazra/github-readme-stats)       |           50 |      0 |              – |    ~22 |     – |     – |    21 | 1 s                   |
|  73 | [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec)                               |          304 |      0 |            192 |    113 |   113 |    75 |    73 | 2 s                   |
|  74 | [nestjs/nest](https://github.com/nestjs/nest)                                               |        1,593 |     10 |              – |   ~328 |     – |     – |   304 | 4 s                   |
|  75 | [FortAwesome/Font-Awesome](https://github.com/FortAwesome/Font-Awesome)                     |        2,902 |      0 |              – |     ~8 |     – |     – |     1 | 9 s                   |
|  76 | [juliangarnier/anime](https://github.com/juliangarnier/anime)                               |          162 |      0 |             54 |     39 |    39 |    38 |    38 | 2 s                   |
|  77 | [Eugeny/tabby](https://github.com/Eugeny/tabby)                                             |          318 |      0 |            274 |    251 |   251 |   208 |   201 | 3 s                   |
|  78 | [asgeirtj/system_prompts_leaks](https://github.com/asgeirtj/system_prompts_leaks)           |          267 |      3 |            367 |    233 |   233 |   214 |   201 | 7 s                   |
|  79 | [strapi/strapi](https://github.com/strapi/strapi)                                           |        4,068 |      6 |              – |   ~505 |     – |     – |   417 | 14 s                  |
|  80 | [hakimel/reveal.js](https://github.com/hakimel/reveal.js)                                   |           69 |      1 |              – |    ~24 |     – |     – |    23 | 1 s                   |
|  81 | [cline/cline](https://github.com/cline/cline)                                               |        2,471 |      0 |              – | ~1,060 |     – |     – |   955 | 16 s                  |
|  82 | [byoungd/up](https://github.com/byoungd/up)                                                 |           20 |      0 |              – |     ~5 |     – |     – |     5 | 1 s                   |
|  83 | [code-yeongyu/oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent)             |        8,226 |      1 |              – | ~2,021 |     – |     – | 1,267 | 32 s                  |
|  84 | [gorhill/uBlock](https://github.com/gorhill/uBlock)                                         |          304 |      0 |            228 |    150 |   150 |   118 |   112 | 4 s                   |
|  85 | [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view)                 |        2,173 |      1 |              – | ~1,199 |     – |     – | 1,054 | 26 s                  |
|  86 | [tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi)                     |          621 |     44 |            224 |    135 |   135 |   122 |   122 | 5 s                   |
|  87 | [expressjs/express](https://github.com/expressjs/express)                                   |          145 |      3 |              3 |      1 |     1 |     1 |     0 | 1 s                   |
|  88 | [Mintplex-Labs/anything-llm](https://github.com/Mintplex-Labs/anything-llm)                 |        1,233 |      2 |              – |   ~460 |     – |     – |   349 | 9 s                   |
|  89 | [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills)           |          107 |      0 |             84 |     69 |    69 |    67 |    67 | 2 s                   |
|  90 | [apache/echarts](https://github.com/apache/echarts)                                         |          803 |      0 |            598 |    411 |   411 |   390 |   383 | 6 s                   |
|  91 | [chartjs/Chart.js](https://github.com/chartjs/Chart.js)                                     |          710 |      3 |             82 |     69 |    69 |    38 |    35 | 2 s                   |
|  92 | [upstash/context7](https://github.com/upstash/context7)                                     |          160 |      0 |             40 |     20 |    20 |    20 |    18 | 2 s                   |
|  93 | [meta/docusaurus](https://github.com/meta/docusaurus)                                       |          819 |      2 |             79 |     28 |    28 |    23 |    23 | 3 s                   |
|  94 | [webpack/webpack](https://github.com/webpack/webpack)                                       |       37,536 |  3,554 |              – | ~1,275 |     – |     – | 1,106 | 36 s                  |
|  95 | [nocodb/nocodb](https://github.com/nocodb/nocodb)                                           |        2,475 |      2 |              – |   ~984 |     – |     – |   920 | 22 s                  |
|  96 | [marktext/marktext](https://github.com/marktext/marktext)                                   |          631 |      0 |            228 |    134 |   134 |   124 |   122 | 4 s                   |
|  97 | [withastro/astro](https://github.com/withastro/astro)                                       |        1,804 |      4 |              – |   ~256 |     – |     – |   208 | 5 s                   |
|  98 | [sansan0/TrendRadar](https://github.com/sansan0/TrendRadar)                                 |           73 |      0 |              – |    ~68 |     – |     – |    64 | 2 s                   |
|  99 | [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) |          206 |      1 |            117 |     77 |    77 |    70 |    69 | 2 s                   |
| 100 | [makeplane/plane](https://github.com/makeplane/plane)                                       |        3,039 |      0 |              – | ~1,186 |     – |     – |   895 | 13 s                  |

## Add a rule

A rule is an object with `id`, `description`, `severity`, `options` and `create()`. Export it from a file in `src/rules/` and add a good and a bad case to `test/rules.test.ts` (a test fails if you forget).

## Develop

Written in TypeScript. The tests and benchmark run the source directly, which needs Node 22.18 or newer; the built version in `dist/` runs on Node 20 or newer.

| Command                | What it does                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `npm test`             | Runs the tests                                                                              |
| `npm run typecheck`    | Checks the types                                                                            |
| `npm run test:built`   | Compiles first, then runs the same tests. For Node 20                                       |
| `npm run lint`         | Checks this project's own code with ESLint                                                  |
| `npm run format:check` | Checks the formatting                                                                       |
| `npm run build`        | Compiles `src/` to `dist/`. Needed after every change, because `principled` runs from there |

GitHub Actions checks every push on Node 24 and Node 20 (`.github/workflows/check.yml`).

### Release

Each version has its own branch, such as `release/0.2.0`:

```sh
git switch -c release/0.2.0 main
npm version 0.2.0 --no-git-tag-version   # raises the version, without a tag
```

Write the release notes in `.github/release-notes/v0.2.0.md`. Without that file, the GitHub release only links to the changes. Commit and push the branch, which runs the checks.

When the version is ready, merge the branch and tag `main`:

```sh
git switch main
git merge --no-ff release/0.2.0
git tag -a v0.2.0 -m "principled 0.2.0"
git push --atomic origin main v0.2.0
```

The tag starts `.github/workflows/release.yml`. It runs all the checks, publishes to npm and writes a GitHub release. If a check fails, nothing is published.

npm accepts this without a token, because the package lists `release.yml` in this repository as its trusted publisher (npmjs.com, package settings).

## Licence

[MIT](LICENSE)
