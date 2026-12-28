# pillarlint

A command-line linter for the **SOLID principles** and the **four pillars of OOP**. Works like ESLint: run it, get the file, line and reason, and fail the build if you want to.

Supports **Angular**, **React** and **Next.js** on the frontend and **Node.js** (Express, Fastify, Koa, NestJS or plain) on the backend, in TypeScript or JavaScript.

It finds warning signs. It can't prove that a design is good, so treat a clean run as a start, not a verdict.

## Use it

It isn't published to npm yet, so build it once and install it from this folder:

```sh
cd /path/to/pillarlint && npm install   # also builds dist/
cd /path/to/your-project
npm install --save-dev "/path/to/pillarlint"
npx pillarlint --init      # optional: writes pillarlint.config.json
npx pillarlint
```

Or add it to `package.json`:

```json
"scripts": { "solid": "pillarlint" }
```

| Command | What it does |
|---|---|
| `pillarlint src/app` | Checks one folder |
| `pillarlint --rules` | Lists the rules |
| `pillarlint --save-baseline` | Accepts today's problems, so later runs show only new ones |
| `pillarlint --max-warnings 0` | Fails on warnings too |
| `pillarlint --format ai` | Output to give to an AI assistant such as Claude: how to act, the rules, one line per problem |
| `pillarlint --format json` | Output for other tools |

Exit codes: `0` passed, `1` problems found, `2` could not run.

In a repository with several apps, run it once in each app's folder, so it picks up that app's `tsconfig.json`.

## Rules

| Rule | Default | What it checks |
|---|---|---|
| `srp/class-size` | warn | A class stays under a line and method limit |
| `srp/cohesion` | warn | The methods of a class work on shared state (the template counts as a user of it) |
| `srp/component-size` | warn | A React function component stays under a line and useState limit |
| `srp/function-size` | warn | A method or function stays under a line limit |
| `srp/max-dependencies` | warn | A class is given few dependencies, by constructor or inject() |
| `srp/mixed-io` | warn | One class does not use several outside systems (files, database, e-mail, …) itself |
| `ocp/no-scattered-switch` | warn | The same set of cases is not switched on in many places |
| `ocp/no-type-chain` | warn | Behaviour for each kind of thing is not one long if/else chain on its name |
| `lsp/call-super-hook` | error | An overridden Angular lifecycle hook calls the inherited one |
| `lsp/no-refused-override` | error | A subclass does not switch off a method it inherits |
| `isp/max-interface-methods` | warn | An interface asks for few methods (data fields are not counted) |
| `isp/max-props` | warn | A React component asks for few props (inherited HTML props are not counted) |
| `isp/no-empty-implementation` | warn | A class can really do everything its interfaces ask for |
| `dip/import-boundaries` | error | One folder does not import from another (does nothing until you set `forbid`) |
| `dip/isolated-folders` | warn | Features side by side do not import from each other (does nothing until you set `folders`) |
| `dip/no-new-service` | error | A class is given its services, it does not create them |
| `inheritance/max-depth` | warn | Inheritance chains stay short (library classes are not counted) |
| `inheritance/no-built-in-extends` | warn | A class holds a collection instead of extending Array, Map or Set |
| `encapsulation/no-bypassed-check` | warn | A field that a method checks before writing is not also writable from outside |
| `abstraction/no-db-in-route` | error | HTTP routes (Next.js, Express, Fastify, Koa, NestJS) go through a service, not the database |
| `encapsulation/no-exposed-state` | warn | Other classes can't change a service's state directly |
| `abstraction/no-http-in-component` | error | UI components do not send HTTP requests themselves (async Server Components may) |
| `polymorphism/no-instanceof-chain` | warn | Behaviour is chosen by overriding, not by testing classes one by one |
| `encapsulation/no-leaked-collection` | warn | A private array, Map or Set is not handed out for others to change |

## Configure

`pillarlint.config.json`:

```json
{
  "paths": ["src"],
  "ignore": ["src/generated"],
  "rules": {
    "srp/class-size": ["error", { "maxLines": 300 }],
    "srp/cohesion": "off",
    "dip/import-boundaries": ["error", {
      "forbid": [{ "from": "src/app/shared", "to": "src/app/features" }]
    }],
    "dip/isolated-folders": ["warn", { "folders": ["src/app/features"] }]
  }
}
```

`forbid` stops one folder importing from another. `folders` stops the folders inside each one importing from each other.

To accept one case in the code, say why:

```ts
// pillarlint-disable-next-line dip/no-new-service -- created per upload
const socket = new SocketService();
```

`/* pillarlint-disable */` covers a whole file.

## Limits

- Sizes and counts are limits you choose, not facts about good design.
- Template use is matched by name, so a name that also appears as plain text in the template counts as used.
- `no-db-in-route` knows common database packages and connections exported as a variable. It doesn't follow a connection returned from a function.
- The baseline remembers that a problem exists, not its size: a class already listed as too long can grow without a new warning.

## Benchmark against Claude

`benchmark/samples.js` holds 52 small labelled samples: 32 with a design problem and 20 clean. Half are for improving the rules (`tune`), half only for scoring (`held-out`).

```sh
npm run benchmark                                    # held-out set, both reviewers
npm run benchmark -- --reviewer pillarlint           # free, no Claude
npm run benchmark -- --split tune --cases            # shows each wrong answer
npm run benchmark -- --model claude-haiku-5-5 --runs 3
```

Claude runs through the Claude Code CLI with your own sign-in, so it uses your plan or credit. Only the samples are sent, never your project.

Held-out results, 2026-12-28 (Claude answered each sample 3 times):

| | Problems found | False alarms | Time per sample | Cost per 100 samples |
|---|---|---|---|---|
| pillarlint, before tuning | 5/16 (31%) | 0/10 | 0.1 s | free |
| pillarlint, after tuning | 11/16 (69%) | 0/10 | 0.3 s | free |
| Claude Opus 5.6, medium effort | 45/48 (94%) | 0/30 | 1.6 s | $0.76 |

Read these with care. The samples are few, short and written by the same author as the rules, so real code will be harder for both. "Found" means naming at least one accepted principle for the sample. The time for pillarlint is mostly starting TypeScript; a real project of about 180 files takes one to two seconds in total.

The two work well together: pillarlint on every commit, Claude for the design questions that need judgement.

## Add a rule

A rule is an object with `id`, `description`, `severity`, `options` and `create()`. Export it from a file in `src/rules/` and add a good and a bad case to `test/rules.test.js` (a test fails if you forget). 

## Develop

Written in TypeScript. The tests and benchmark run the source directly, which needs Node 22.18 or newer; the built version in `dist/` runs on Node 20 or newer.

| Command | What it does |
|---|---|
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |
| `npm run build` | Compiles `src/` to `dist/`. Needed after every change, because `pillarlint` runs from there |
