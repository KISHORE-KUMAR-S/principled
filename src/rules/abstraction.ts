import { isBuiltin } from "node:module";
import ts from "typescript";
import { type NamedFunction, namedFunctions, some, walk } from "../ast.ts";
import type { ClassModel } from "../class-model.ts";
import type { Project } from "../project.ts";
import { DATABASES, PRISMA_CLIENT, isVendor } from "../packages.ts";
import { isRoute } from "../routes.ts";
import { defineRule } from "../types.ts";

const GLOBALS = ["window", "globalThis", "self"];

/** Calls on an HTTP client that send nothing. */
const SENDS_NOTHING = /^(isAxiosError|isCancel)$/;

/** Names of data that is already in memory, such as `dataUrl` or `webpBase64`. Not `userDataUrl`, which can be an address. */
const IN_MEMORY_NAME = /^(data_?ur[li]|blob)$|base64$/i;
const MAKES_IN_MEMORY = /(^|\.)(toDataURL|createObjectURL)$/;

/** `fetch(dataUrl)` only converts data that the page already has. */
function isInMemory(url: ts.Expression | undefined, project: Project): boolean {
  if (!url) return false;
  if (ts.isNonNullExpression(url) || ts.isParenthesizedExpression(url))
    return isInMemory(url.expression, project);
  if (ts.isStringLiteralLike(url) || ts.isTemplateExpression(url))
    return /^[`'"](data|blob):/.test(url.getText());
  if (ts.isCallExpression(url))
    return MAKES_IN_MEMORY.test(url.expression.getText());
  if (ts.isPropertyAccessExpression(url))
    return IN_MEMORY_NAME.test(url.name.text);
  if (!ts.isIdentifier(url)) return false;
  return (
    IN_MEMORY_NAME.test(url.text) ||
    project
      .declarationsOf(url)
      .some(
        (d) =>
          ts.isVariableDeclaration(d) &&
          d.initializer !== undefined &&
          ts.isCallExpression(d.initializer) &&
          MAKES_IN_MEMORY.test(d.initializer.expression.getText()),
      )
  );
}

const isReactClass = (c: ClassModel) =>
  c.node.heritageClauses?.some((h) =>
    h.types.some((t) =>
      /^(React\.)?(Pure)?Component$/.test(t.expression.getText()),
    ),
  );

export const noHttpInComponent = defineRule({
  id: "abstraction/no-http-in-component",
  description:
    "UI components do not send HTTP requests themselves (async Server Components may)",
  severity: "error",
  options: { clients: ["fetch", "axios", "ky"] },
  create({ options, project, report }) {
    const isOwn = (name: ts.Node) =>
      project.declarationsOf(name).some((d) => project.isOwn(d));

    /** What a call sends its request with, if it sends one. */
    const clientOf = (n: ts.Node): string | undefined => {
      if (ts.isNewExpression(n))
        return n.expression.getText() === "XMLHttpRequest" &&
          !isOwn(n.expression)
          ? "XMLHttpRequest"
          : undefined;
      if (!ts.isCallExpression(n) || isInMemory(n.arguments[0], project))
        return undefined;
      const member = ts.isPropertyAccessExpression(n.expression)
        ? n.expression.name.text
        : undefined;
      const callee = ts.isPropertyAccessExpression(n.expression)
        ? n.expression.expression
        : n.expression;
      if (!ts.isIdentifier(callee) || isOwn(callee)) return undefined; // also the project's own wrapper
      if (member === "fetch" && GLOBALS.includes(callee.text))
        return options.clients.includes("fetch") ? "fetch" : undefined;
      if (member && SENDS_NOTHING.test(member)) return undefined;
      return [callee.text, project.wholePackageOf(callee)].find(
        (name) => name && options.clients.includes(name),
      );
    };

    const checkRequests = (component: ts.Node, name: string) =>
      walk(component, (n) => {
        const client = clientOf(n);
        if (client)
          report(
            n,
            name,
            `${name} calls ${client} directly. Move the request into a hook or an API module`,
          );
      });

    return {
      class(c) {
        if (c.isView && c.dependencies.includes("HttpClient"))
          report(
            c.node.name ?? c.node,
            c.name,
            `${c.name} uses HttpClient directly. Move the request into a service`,
          );
        if (isReactClass(c)) checkRequests(c.node, c.name);
      },
      function(f) {
        if (f.isComponent && !f.isAsync) checkRequests(f.node, f.name);
      },
    };
  },
});

/** The names in `import { a, type B } from …` `const { a } = require(…)` or `require(…).a`; undefined when it takes the whole package. */
function namesTaken(
  node: ts.Node,
): { name: string; isType: boolean }[] | undefined {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    const named = clause?.namedBindings;
    if (!named || clause.name || !ts.isNamedImports(named)) return undefined;
    return named.elements.map((e) => ({
      name: (e.propertyName ?? e.name).text,
      isType: e.isTypeOnly,
    }));
  }
  let { parent } = node;
  while (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent))
    parent = parent.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name.text !== "then")
    return [{ name: parent.name.text, isType: false }];
  if (
    !ts.isVariableDeclaration(parent) ||
    !ts.isObjectBindingPattern(parent.name) ||
    parent.name.elements.some((e) => e.dotDotDotToken)
  )
    return undefined;
  return parent.name.elements.map((e) => ({
    name: (e.propertyName ?? e.name).getText(),
    isType: false,
  }));
}

/** Takes nothing that can run a query. With Prisma, only PrismaClient can. */
function isOnlyData(node: ts.Node, specifier: string) {
  const isPrisma = PRISMA_CLIENT.test(specifier);
  return namesTaken(node)?.every(
    (n) => n.isType || (isPrisma && n.name !== "PrismaClient"),
  );
}

export const noDbInRoute = defineRule({
  id: "abstraction/no-db-in-route",
  description:
    "HTTP routes (Next.js, Express, Fastify, Koa, NestJS) go through a service, not the database",
  severity: "error",
  options: {},
  create({ project, report }) {
    const usesDatabase = (file: ts.SourceFile) =>
      project.importsOf(file).some((i) => DATABASES.test(i.specifier));

    /** A connection such as `export const db = new Pool()`, but not a repository built around one. */
    const isConnection = (d: ts.Declaration) => {
      const value = ts.isVariableDeclaration(d)
        ? d.initializer
        : ts.isExportAssignment(d)
          ? d.expression
          : undefined;
      if (!value || !project.isOwn(d) || !usesDatabase(d.getSourceFile()))
        return false;
      if (ts.isObjectLiteralExpression(value) || ts.isFunctionLike(value))
        return false;
      let fromPackage = false;
      const type = ts.isVariableDeclaration(d) ? d.type : undefined;
      for (const part of [type, value]) {
        if (part)
          walk(part, (n) => {
            if (
              ts.isIdentifier(n) &&
              DATABASES.test(project.packageOf(n) ?? "")
            )
              fromPackage = true;
          });
      }
      return fromPackage;
    };

    return {
      file(file) {
        if (!isRoute(file, project)) return;
        for (const { node, specifier } of project.importsOf(file)) {
          if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly)
            continue;
          if (isHealthCheck(node, project.relative(file.fileName))) continue;
          const names: ts.Identifier[] = [];
          if (ts.isImportDeclaration(node)) {
            walk(node, (n) => {
              if (ts.isImportSpecifier(n) || ts.isImportClause(n))
                if (n.name) names.push(n.name);
            });
          }
          if (
            (DATABASES.test(specifier) && !isOnlyData(node, specifier)) ||
            names.some((n) => project.declarationsOf(n).some(isConnection))
          ) {
            report(
              node,
              specifier,
              `This route uses the database directly (${specifier}). Move the query into a service or repository`,
            );
          }
        }
      },
    };
  },
});

const HEALTH =
  /(^|\/)(health|healthz|ready|readyz|live|livez|ping|status)(\/|$)/i;

/** A health check has to ask the database itself: `/api/health/route.ts` or `app.get("/health", …)`. */
function isHealthCheck(node: ts.Node, file: string) {
  if (HEALTH.test(file.replace(/\/?(route|index)?\.[jt]sx?$/, ""))) return true;
  return (
    ts.findAncestor(node, (n) => {
      const path = ts.isCallExpression(n) && n.arguments[0];
      return !!path && ts.isStringLiteralLike(path) && HEALTH.test(path.text);
    }) !== undefined
  );
}

/** Types that describe an answer from a library, as opposed to a connection someone has to create. */
const RAW_ANSWER = /(Response|Result|Row|Document|Snapshot|Cursor)$/;

export const noLeakedResponse = defineRule({
  id: "abstraction/no-leaked-response",
  description:
    "Data access does not hand its library's raw response to the rest of the app",
  severity: "warn",
  options: {},
  create({ project, report }) {
    const rawIn = (node: ts.Node | undefined) => {
      let raw: string | undefined;
      if (node)
        walk(node, (n) => {
          if (
            !ts.isTypeReferenceNode(n) ||
            !ts.isIdentifier(n.typeName) ||
            !RAW_ANSWER.test(n.typeName.text)
          )
            return;
          const from = project.packageOf(n.typeName) ?? "";
          if (isVendor(from) || from === "@angular/common/http")
            raw = n.typeName.text;
        });
      return raw;
    };
    return {
      class(c) {
        for (const m of c.methods) {
          if (
            !ts.isMethodDeclaration(m.node) ||
            ts.isPrivateIdentifier(m.node.name) ||
            m.node.modifiers?.some((x) =>
              [
                ts.SyntaxKind.PrivateKeyword,
                ts.SyntaxKind.ProtectedKeyword,
              ].includes(x.kind),
            )
          )
            continue;
          const raw = rawIn(m.node.type);
          if (raw)
            report(
              m.node.name,
              `${c.name}.${m.name}`,
              `${c.name}.${m.name} returns a raw ${raw}, so its callers have to know the library behind it. Return your own type`,
            );
        }
      },
      function(f) {
        if (/interceptor/i.test(f.name)) return; // works on raw responses by definition
        // const [response] = useState<AxiosResponse>(); … return response;
        let raw = rawIn(f.node.type);
        if (!raw && /^use[A-Z]/.test(f.name)) {
          walk(f.node, (n) => {
            if (
              !ts.isVariableDeclaration(n) ||
              !ts.isArrayBindingPattern(n.name) ||
              !n.initializer
            )
              return;
            const state = n.name.elements[0]?.getText();
            const isReturned = some(
              f.node,
              (r) =>
                ts.isReturnStatement(r) &&
                r.expression !== undefined &&
                some(
                  r.expression,
                  (x) => ts.isIdentifier(x) && x.text === state,
                ),
            );
            if (isReturned) raw ??= rawIn(n.initializer);
          });
        }
        if (raw)
          report(
            f.nameNode,
            f.name,
            `${f.name} returns a raw ${raw}, so its callers have to know the library behind it. Return your own type`,
          );
      },
    };
  },
});

export const noRepeatedParsing = defineRule({
  id: "abstraction/no-repeated-parsing",
  description: "Only one place knows how a value is packed into a string",
  severity: "warn",
  options: { max: 1 },
  create({ options, report }) {
    const places = new Map<string, { at: ts.Node; functions: Set<string> }>();
    return {
      file(file) {
        for (const f of namedFunctions(file)) {
          walk(f.body, (n) => {
            // order.slot.split('|')
            if (
              !ts.isCallExpression(n) ||
              !ts.isPropertyAccessExpression(n.expression) ||
              n.expression.name.text !== "split"
            )
              return;
            const { expression } = n.expression;
            const [by] = n.arguments;
            if (
              !ts.isPropertyAccessExpression(expression) ||
              !by ||
              !ts.isStringLiteralLike(by) ||
              !by.text.trim()
            )
              return;
            if (
              /(name|path|url|email|text|content|body|csv|date|type|version)$/i.test(
                expression.name.text,
              )
            )
              return; // widely known formats
            const key = `${expression.name.text}.split(${by.getText()})`;
            const entry = places.get(key) ?? { at: n, functions: new Set() };
            entry.functions.add(f.name);
            places.set(key, entry);
          });
        }
      },
      finish() {
        for (const [key, { at, functions }] of places) {
          if (functions.size > options.max)
            report(
              at,
              key,
              `${[...functions].join(" and ")} each take this value apart with ${key}. Do it once, and give the parts names`,
            );
        }
      },
    };
  },
});

export const noMagicIndex = defineRule({
  id: "abstraction/no-magic-index",
  description: "UI code reads named fields, not row[3]",
  severity: "warn",
  options: { max: 3 },
  create({ options, report }) {
    const check = (at: ts.Node, name: string, text: string) => {
      const indexes = new Map<string, Set<string>>();
      for (const [, variable, index] of text.matchAll(
        /(?<![\w$.])([A-Za-z_$][\w$]*)\[(\d+)\]/g,
      ))
        indexes.set(variable, (indexes.get(variable) ?? new Set()).add(index));
      for (const [variable, used] of indexes) {
        if (used.size > options.max && !/match/i.test(variable))
          report(
            at,
            `${name}.${variable}`,
            `${name} has to know what each position of ${variable} means (${[...used].map((i) => `[${i}]`).join(", ")}). Turn it into an object with named fields where the data is loaded`,
          );
      }
    };
    return {
      class(c) {
        if (c.isView)
          check(
            c.node.name ?? c.node,
            c.name,
            c.node.getText() + c.templateText,
          );
      },
      function(f) {
        if (f.isComponent) check(f.nameNode, f.name, f.node.getText());
      },
    };
  },
});

const OPENS = /^(open|begin|start|connect|allocate|acquire|lock|save)([A-Z]|$)/;
const CLOSES =
  /^(close|end|commit|release|disconnect|restore|unlock|free|finish)([A-Z]|$)/;

/** A canvas, which the browser defines. */
const DRAWS =
  /^(beginPath|closePath|(clear|fill|stroke)Rect|(fill|stroke)Text|drawImage|roundRect|(get|put)ImageData)$/;

/** The methods called on each helper. */
type Steps = Map<string, Set<string>>;

export const noExposedSteps = defineRule({
  id: "abstraction/no-exposed-steps",
  description:
    "Callers do not have to run every low-level step of a helper in the right order",
  severity: "warn",
  options: { max: 4 },
  create({ options, project, report }) {
    const check = (f: Pick<NamedFunction, "name" | "nameNode" | "body">) => {
      // A callback runs at another time, so its calls are not steps of the same job.
      const scopes: ts.Node[] = [f.body];
      const visit = (scope: ts.Node, n: ts.Node, found: Steps) => {
        if (n !== scope && ts.isFunctionLike(n)) scopes.push(n);
        else {
          addStep(n, found);
          ts.forEachChild(n, (child) => visit(scope, child, found));
        }
      };
      const reported = new Set<string>();
      for (const scope of scopes) {
        const steps: Steps = new Map();
        visit(scope, scope, steps);
        reportSteps(f, steps, reported);
      }
    };
    const addStep = (n: ts.Node, steps: Steps) => {
      if (
        !ts.isCallExpression(n) ||
        !ts.isPropertyAccessExpression(n.expression)
      )
        return;
      const receiver = n.expression.expression;
      const isHelper =
        ts.isIdentifier(receiver) ||
        (ts.isPropertyAccessExpression(receiver) &&
          receiver.expression.kind === ts.SyntaxKind.ThisKeyword);
      const isNodeModule =
        ts.isIdentifier(receiver) &&
        isBuiltin(project.packageOf(receiver) ?? "");
      if (isHelper && !isNodeModule && project.mayBeOwn(receiver))
        steps.set(
          receiver.getText(),
          (steps.get(receiver.getText()) ?? new Set()).add(
            n.expression.name.text,
          ),
        );
    };
    const reportSteps = (
      f: Pick<NamedFunction, "name" | "nameNode">,
      steps: Steps,
      reported: Set<string>,
    ) => {
      for (const [helper, used] of steps) {
        const names = [...used];
        if (reported.has(helper) || names.some((n) => DRAWS.test(n))) continue;
        if (
          names.length > options.max &&
          names.some((n) => OPENS.test(n)) &&
          names.some((n) => CLOSES.test(n))
        ) {
          reported.add(helper);
          report(
            f.nameNode,
            `${f.name}.${helper}`,
            `${f.name} has to call ${names.length} steps of ${helper} in the right order (${names.join(", ")}). Give ${helper} one method that does the whole job`,
          );
        }
      }
    };
    return { file: (file) => namedFunctions(file).forEach(check) };
  },
});
