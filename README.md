# principled

A command-line linter for the **SOLID principles** and the **four pillars of OOP**. Works like ESLint: run it, get the file, line and reason, and fail the build if you want to.

Supports **Angular**, **React** and **Next.js** on the frontend and **Node.js** (Express, Fastify, Koa, NestJS or plain) on the backend, in TypeScript or JavaScript.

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
npm install --save-dev ./tools/principled-0.1.0.tgz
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

| Command                        | What it does                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `principled src/app`           | Checks one folder                                                                             |
| `principled --rules`           | Lists the rules                                                                               |
| `principled --save-baseline`   | Accepts today's problems, so later runs show only new ones                                    |
| `principled --max-warnings 0`  | Fails on warnings too                                                                         |
| `principled --only solid`      | Checks the SOLID principles only. `--only oop` checks the OOP concepts only                   |
| `principled --format summary`  | A short "caveman" prompt for an AI agent: verify each problem, then fix the real ones         |
| `principled --ai src/app/cart` | Also has Claude review each file (see below)                                                  |
| `principled --format ai`       | Output to give to an AI assistant such as Claude: how to act, the rules, one line per problem |
| `principled --format json`     | Output for other tools                                                                        |

Exit codes: `0` passed, `1` problems found, `2` could not run.

In a repository with several apps, run it once in each app's folder, so it picks up that app's `tsconfig.json`.

With `npm run`, add `-s` when you copy or pipe the prompt, so npm's own lines stay out: `npm run -s summary`.

### Review with Claude

`--ai` adds a Claude review to the rules. It is off by default because it sends your code to Claude: each file, plus the project files it imports. It makes one request per file through the Claude Code CLI with your own sign-in, so it uses your plan or credit. It refuses more than 20 files unless you raise `--ai-max-files`. Its findings are warnings named `<principle>/claude`, and answers can differ between runs.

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
- The baseline remembers that a problem exists, not its size: a class already listed as too long can grow without a new warning.

## Benchmark against Claude

Both benchmarks call Claude through the Claude Code CLI with your own sign-in, so they use your plan or credit.

### Small samples with a known answer

`tune` (146 samples, in `benchmark/samples.ts` and `learned.json`) is for improving the rules. `held-out` (47 samples: 27 with a design problem, 20 clean) is only for scoring. Once a held-out sample has been used to improve a rule, move the set to `learned.json` and write a new one.

```sh
npm run benchmark -- --reviewer principled           # free, no Claude
npm run benchmark -- --reviewer claude
npm run benchmark -- --split tune --cases            # shows each wrong answer
```

Held-out results, 2026-12-28, one run each:

|                                | Problems found | False alarms |
| ------------------------------ | -------------- | ------------ |
| principled, first 29 rules     | 9/27 (33%)     | 0/20         |
| principled, all rules          | 17/27 (63%)    | 0/20         |
| Claude Opus 5.6, medium effort | 26/27 (96%)    | 0/20         |

On the `tune` set the rules find 84 of 86, but they were written from those samples, so that number says little.

### Real projects

```sh
npm run benchmark:projects             # free: uses the saved answers
npm run benchmark:projects -- --ask    # sends files without a saved answer to Claude, twice each
```

List your projects in `benchmark/projects.local.json` as `{ "my-app": "/path/to/my-app" }`. It takes 6 files of at least 40 lines from each, always the same ones, chosen without looking at the findings. Real code has no answer key, so this measures agreement: Claude reviews every file twice, and is also compared with itself. The paths and answers stay out of git.

Results on 11 projects (1,819 files, 66 of them compared), 2026-12-28:

|                            | Finds what Claude finds |
| -------------------------- | ----------------------- |
| principled, first 29 rules | 48%                     |
| principled, all rules      | 48%                     |
| Claude, second review      | 90%                     |

Of the 13 findings from the rules, 5 were in neither review by Claude. The answers cost $8.10 at API prices.

### What this means

- The newer rules nearly doubled the score on the small samples, but made no difference on these 66 real files. What is left there depends on meaning, such as a small dashboard component that also signs people in.
- The rules are not equal to Claude: they miss about a third of the small samples and half of what Claude finds in real code.
- `--ai` closes that gap, because it asks Claude.
- The samples are short and written by Claude, which favours Claude. The real-code set is small, so read its percentages as rough.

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

With everything committed on `main`:

```sh
npm version patch        # or minor, or major: raises the version, commits and tags it
git push --follow-tags
```

The tag starts `.github/workflows/release.yml`. It runs all the checks, publishes to npm and writes a GitHub release. If a check fails, nothing is published.

npm accepts this without a token, because the package lists `release.yml` in this repository as its trusted publisher (npmjs.com, package settings).

## Licence

[MIT](LICENSE)
