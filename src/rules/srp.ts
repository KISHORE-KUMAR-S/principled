import ts from "typescript";
import {
  HOOKS,
  lineCount,
  lineCountWithoutTable,
  namedFunctions,
  rootOf,
  walk,
} from "../ast.ts";
import { ClassModel } from "../class-model.ts";
import { outsideSystems } from "../packages.ts";
import { isRoute } from "../routes.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

const isTooLong = (node: ts.Node, max: number) =>
  lineCount(node) > max && lineCountWithoutTable(node, max) > max;

export const classSize = defineRule({
  id: "srp/class-size",
  description: "A class stays under a line and method limit",
  severity: "warn",
  options: { maxLines: 400, maxMethods: 20 },
  create: ({ options, report }) => ({
    class(c) {
      const lines = lineCount(c.node);
      // Angular decides which hooks exist, so they don't count against the class.
      const methods = c.methods.filter(
        (m) => !HOOKS.has(m.name) && !ts.isAccessor(m.node),
      ).length;
      const over: string[] = [];
      if (isTooLong(c.node, options.maxLines))
        over.push(`${lines} lines (max ${options.maxLines})`);
      if (methods > options.maxMethods)
        over.push(`${methods} methods (max ${options.maxMethods})`);
      if (over.length)
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} has ${over.join(" and ")}. Split out what changes for a different reason`,
        );
    },
  }),
});

export const functionSize = defineRule({
  id: "srp/function-size",
  description: "A method or function stays under a line limit",
  severity: "warn",
  options: { maxLines: 100 },
  create: ({ options, report }) => ({
    class(c) {
      for (const m of c.methods) {
        const lines = lineCount(m.node);
        if (isTooLong(m.node, options.maxLines))
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} has ${lines} lines (max ${options.maxLines}). Move steps into smaller, named methods`,
          );
      }
    },
    function(f) {
      const lines = lineCount(f.node);
      if (!f.isComponent && isTooLong(f.node, options.maxLines))
        report(
          f.nameNode,
          f.name,
          `${f.name} has ${lines} lines (max ${options.maxLines}). Move steps into smaller, named functions`,
        );
    },
  }),
});

export const componentSize = defineRule({
  id: "srp/component-size",
  description:
    "A React function component stays under a line and useState limit",
  severity: "warn",
  options: { maxLines: 250, maxStates: 7 },
  create: ({ options, report }) => ({
    function(f) {
      if (!f.isComponent) return;
      const lines = lineCount(f.node);
      const over: string[] = [];
      if (isTooLong(f.node, options.maxLines))
        over.push(`${lines} lines (max ${options.maxLines})`);
      if (f.stateCount > options.maxStates)
        over.push(`${f.stateCount} useState calls (max ${options.maxStates})`);
      if (over.length)
        report(
          f.nameNode,
          f.name,
          `${f.name} has ${over.join(" and ")}. Move state into a hook, or markup into smaller components`,
        );
    },
  }),
});

export const maxDependencies = defineRule({
  id: "srp/max-dependencies",
  description: "A class is given few dependencies, by constructor or inject()",
  severity: "warn",
  options: { max: 7 },
  create: ({ options, report }) => ({
    class(c) {
      const count = c.dependencies.length;
      if (count > options.max)
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} has ${count} dependencies (max ${options.max}). Group those used together behind one service, or split the class`,
        );
    },
  }),
});

export const cohesion = defineRule({
  id: "srp/cohesion",
  description:
    "The methods of a class work on shared state (the template counts as a user of it)",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      const users = c.methods.map((m) => ({
        name: m.name,
        uses: ClassModel.membersUsed(m.node),
      }));
      if (
        !users.every(
          (u): u is { name: string; uses: Set<string> } => u.uses !== null,
        )
      )
        return; // `this` is passed on, so anything may be shared
      const groups: { names: Set<string>; methods: string[] }[] = [];
      const join = (names: string[], method?: string) => {
        const touching = groups.filter((g) =>
          names.some((n) => g.names.has(n)),
        );
        const merged = {
          names: new Set(names),
          methods: method ? [method] : [],
        };
        for (const g of touching) {
          g.names.forEach((n) => merged.names.add(n));
          for (const m of g.methods)
            if (!merged.methods.includes(m)) merged.methods.push(m);
          groups.splice(groups.indexOf(g), 1);
        }
        groups.push(merged);
      };
      for (const u of users) if (u.uses.size) join([u.name, ...u.uses], u.name);
      if (c.templateWords.size) join([...c.templateWords]);
      const separate = groups.filter((g) => g.methods.length > 1);
      // One group plus several lone methods, each with state of its own, is just as separate.
      const state = new Set(
        c.node.members
          .filter((m) => ts.isPropertyDeclaration(m) && m.initializer)
          .map((m) => m.name!.getText()),
      );
      const ownsState = groups.filter((g) =>
        [...g.names].some((n) => state.has(n)),
      ).length;
      const isScattered =
        !c.isView &&
        !/(Store|State|Facade|Api|Config|Settings)$/.test(c.name) &&
        separate.length === 1 &&
        groups.length > 2 &&
        ownsState > 1;
      if (isScattered) {
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} has ${groups.length} sets of methods that share nothing: ${groups.map((g) => g.methods[0]).join(", ")}. Give each its own class`,
        );
        return;
      }
      if (separate.length < 2) return;
      const list = separate
        .map(
          (g) =>
            `[${g.methods.slice(0, 3).join(", ")}${g.methods.length > 3 ? ", …" : ""}]`,
        )
        .join(" and ");
      report(
        c.node.name ?? c.node,
        c.name,
        `${c.name} has ${separate.length} groups of methods that share nothing: ${list}. Give each group its own class`,
      );
    },
  }),
});

export const mixedIo = defineRule({
  id: "srp/mixed-io",
  description:
    "One class does not use several outside systems (files, database, e-mail, …) itself",
  severity: "warn",
  options: { max: 1 },
  create: ({ options, project, report }) => ({
    class(c) {
      const kinds = outsideSystems(c.node, project);
      if (kinds.size > options.max)
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} works with ${[...kinds].join(" and ")} itself. Give each its own class`,
        );
    },
  }),
});

/** Method names that say which kind of work a class has taken on. */
const JOBS: [string, RegExp][] = [
  ["storage", /^(save|persist|insert|store|saveTo\w+|writeTo\w+)([A-Z]|$)/],
  ["notification", /^(send|email|notify|sms)([A-Z]|$)/],
  [
    "presentation",
    /^(render|print|display|toHtml|toPdf|toCsv|format)([A-Z]|$)/,
  ],
  ["validation", /^(validate|check|verify)([A-Z]|$)/],
  ["parsing", /^(parse|import)([A-Z]|$)/],
  ["security", /^(hash|encrypt|decrypt|authenticate|login)([A-Z]|$)/],
  ["calculation", /^(calculate|calc|compute)([A-Z]|$)/],
];

const JOB_OF_SYSTEM: Record<string, string> = {
  "a database": "storage",
  files: "storage",
  "e-mail": "notification",
  messages: "notification",
};

const MARKUP = "HTML";

/** Makes an id or a checksum, which protects nothing. */
const MAKES_ID = /^(createHash|randomUUID|randomBytes|randomInt)$/;

/** The kinds of work done in the code itself, as opposed to handed to another object. */
function jobsIn(node: ts.Node, project: Project): Set<string> {
  const jobs = new Set<string>();
  for (const system of outsideSystems(node, project))
    jobs.add(JOB_OF_SYSTEM[system] ?? system);
  let checks = 0;
  let multiplies = false;
  let sums = false;
  let rounds = false;
  walk(node, (n) => {
    if (ts.isIfStatement(n)) {
      const then = ts.isBlock(n.thenStatement)
        ? n.thenStatement.statements[0]
        : n.thenStatement;
      if (then && ts.isThrowStatement(then)) checks++;
    }
    if (ts.isBinaryExpression(n)) {
      if (
        [
          ts.SyntaxKind.AsteriskToken,
          ts.SyntaxKind.AsteriskEqualsToken,
        ].includes(n.operatorToken.kind)
      )
        multiplies = true;
      if (n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) sums = true;
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const [first] = n.arguments;
      if (n.expression.name.text === "reduce") sums = true;
      if (n.expression.expression.getText() === "Math") rounds = true;
      if (n.expression.name.text === "exec" && checks) jobs.add("parsing");
      if (
        n.expression.name.text === "split" &&
        first &&
        ts.isStringLiteralLike(first) &&
        /^[\n,;\t]$/.test(first.text)
      )
        jobs.add("parsing");
    }
    if (
      (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) &&
      /<(\w+)[^<>]*>[\s\S]*<\/|<(h\d|p|ul|table|tr|div|html)>/.test(n.getText())
    )
      jobs.add(MARKUP);
    if (
      ts.isIdentifier(n) &&
      /^((node:)?crypto|bcrypt(js)?|jsonwebtoken|argon2)$/.test(
        project.packageOf(n) ?? "",
      ) &&
      !MAKES_ID.test(
        ts.isPropertyAccessExpression(n.parent) ? n.parent.name.text : n.text,
      )
    )
      jobs.add("security");
  });
  if (checks >= 2) jobs.add("validation");
  if (multiplies && (sums || rounds)) jobs.add("calculation");
  return jobs;
}

export const mixedJobs = defineRule({
  id: "srp/mixed-jobs",
  description:
    "One class or function does not store, validate, calculate, present and notify all by itself",
  severity: "warn",
  options: { max: 2 },
  create({ options, project, report }) {
    const check = (node: ts.Node, name: string, jobs: Set<string>) => {
      // Building a page is never part of another job, so with one it is already two. An e-mail is a page that is sent.
      const others = [...jobs].filter(
        (j) => !["presentation", "notification", "security"].includes(j),
      );
      if (
        jobs.size > options.max ||
        (jobs.has(MARKUP) && others.some((j) => j !== MARKUP))
      )
        report(
          node,
          name,
          `${name} does ${jobs.size} kinds of work itself: ${[...jobs].join(", ")}. Move each into its own unit and let ${name} call them`,
        );
    };
    return {
      class(c) {
        if (c.isView) return;
        const jobs = jobsIn(c.node, project);
        for (const m of c.methods)
          for (const [job, names] of JOBS)
            if (names.test(m.name)) jobs.add(job);
        check(c.node.name ?? c.node, c.name, jobs);
      },
      function(f) {
        if (!f.isComponent) check(f.nameNode, f.name, jobsIn(f.node, project));
      },
    };
  },
});

const ANSWERS =
  /^(calculate|calc|compute|format|parse|validate|is|has|can|count|total|sum|estimate|convert)([A-Z]|$)/;
const EFFECTS =
  /^(send|save|insert|update|delete|remove|publish|append|notify|email|persist|charge|dispatch|enqueue)([A-Z]|$)/;

export const noHiddenEffect = defineRule({
  id: "srp/no-hidden-effect",
  description:
    "A function named after an answer (calculate…, is…, format…) does not also save or send",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      for (const f of namedFunctions(file)) {
        if (!ANSWERS.test(f.name)) continue;
        const given = new Set(f.parameters.map((p) => p.name.getText()));
        let effect: string | undefined;
        walk(f.body, (n) => {
          if (
            effect ||
            !ts.isCallExpression(n) ||
            !ts.isPropertyAccessExpression(n.expression) ||
            !EFFECTS.test(n.expression.name.text)
          )
            return;
          const receiver = n.expression.expression;
          const root = rootOf(receiver);
          const isGiven =
            (ts.isIdentifier(receiver) && given.has(receiver.text)) ||
            (root !== receiver && root.kind === ts.SyntaxKind.ThisKeyword);
          if (isGiven && project.mayBeOwn(receiver))
            effect = n.expression.getText();
        });
        if (effect)
          report(
            f.nameNode,
            f.name,
            `${f.name} sounds like it only works something out, but it also calls ${effect}. Do that in the caller`,
          );
      }
    },
  }),
});

export const noQueryInRoute = defineRule({
  id: "srp/no-query-in-route",
  description: "An HTTP route does not also write the SQL and apply the rules",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      if (!isRoute(file, project)) return;
      let first: ts.Node | undefined;
      walk(file, (n) => {
        if (
          first ||
          !ts.isCallExpression(n) ||
          !ts.isPropertyAccessExpression(n.expression)
        )
          return;
        const isQuery =
          /^(query|execute|run|all|raw|\$queryRaw(Unsafe)?)$/.test(
            n.expression.name.text,
          );
        if (
          isQuery &&
          /^[`'"]\s*(select|insert|update|delete|with)\s/i.test(
            n.arguments[0]?.getText() ?? "",
          )
        )
          first = n;
      });
      if (first)
        report(
          first,
          project.relative(file.fileName),
          "This route handles the request and also queries the database. Move the query and the rules around it into a service",
        );
    },
  }),
});
