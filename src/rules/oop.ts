import ts from "typescript";
import {
  branchesIn,
  equality,
  hasModifier,
  isOnThis,
  walk,
  writesIn,
} from "../ast.ts";
import { DATABASES } from "../packages.ts";
import { ClassModel } from "../class-model.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

const WRITABLE = /^(new\s+(Behavior|Replay|Async)?Subject\b|signal\s*[<(])/;

export const noExposedState = defineRule({
  id: "encapsulation/no-exposed-state",
  description: "Other classes can't change a service's state directly",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (!c.isService) return; // component fields have to be public for the template
      for (const m of c.node.members) {
        if (
          !ts.isPropertyDeclaration(m) ||
          ts.isPrivateIdentifier(m.name) ||
          m.name.getText().startsWith("_")
        )
          continue;
        if (
          m.initializer &&
          (ts.isArrowFunction(m.initializer) ||
            ts.isFunctionExpression(m.initializer))
        )
          continue;
        if (
          hasModifier(m, ts.SyntaxKind.PrivateKeyword) ||
          hasModifier(m, ts.SyntaxKind.ProtectedKeyword)
        )
          continue;
        const name = `${c.name}.${m.name.getText()}`;
        if (m.initializer && WRITABLE.test(m.initializer.getText()))
          report(
            m.name,
            name,
            `Anyone can push values into ${name}. Keep it private and expose a read-only version`,
          );
        else if (!hasModifier(m, ts.SyntaxKind.ReadonlyKeyword))
          report(
            m.name,
            name,
            `Anyone can overwrite ${name}. Make it private or readonly`,
          );
      }
    },
  }),
});

export const noHttpInComponent = defineRule({
  id: "abstraction/no-http-in-component",
  description:
    "UI components do not send HTTP requests themselves (async Server Components may)",
  severity: "error",
  options: { clients: ["fetch", "axios", "ky"] },
  create: ({ options, project, report }) => ({
    class(c) {
      if (c.isView && c.dependencies.includes("HttpClient"))
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} uses HttpClient directly. Move the request into a service`,
        );
    },
    function(f) {
      if (!f.isComponent || f.isAsync) return;
      walk(f.node, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = ts.isPropertyAccessExpression(n.expression)
          ? n.expression.expression
          : n.expression;
        if (!ts.isIdentifier(callee) || !options.clients.includes(callee.text))
          return;
        if (project.declarationsOf(callee).some((d) => project.isOwn(d)))
          return; // the project's own wrapper
        report(
          n,
          f.name,
          `${f.name} calls ${callee.text} directly. Move the request into a hook or an API module`,
        );
      });
    },
  }),
});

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
      if (
        !ts.isVariableDeclaration(d) ||
        !d.initializer ||
        !project.isOwn(d) ||
        !usesDatabase(d.getSourceFile())
      )
        return false;
      if (
        ts.isObjectLiteralExpression(d.initializer) ||
        ts.isFunctionLike(d.initializer)
      )
        return false;
      let fromPackage = false;
      for (const part of [d.type, d.initializer]) {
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
          const names: ts.Identifier[] = [];
          if (ts.isImportDeclaration(node)) {
            walk(node, (n) => {
              if (ts.isImportSpecifier(n) || ts.isImportClause(n))
                if (n.name) names.push(n.name);
            });
          }
          if (
            DATABASES.test(specifier) ||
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

function isRoute(file: ts.SourceFile, project: Project) {
  const name = project.relative(file.fileName);
  if (
    /(^|\/)app\/(.*\/)?route\.[jt]sx?$/.test(name) ||
    /(^|\/)pages\/api\//.test(name)
  )
    return true;
  let found = false;
  walk(file, (n) => {
    if (
      ts.isDecorator(n) &&
      ts.isCallExpression(n.expression) &&
      n.expression.expression.getText() === "Controller"
    )
      found = true;
    // app.get('/users', …): a path, then at least one handler
    if (
      !ts.isCallExpression(n) ||
      !ts.isPropertyAccessExpression(n.expression) ||
      n.arguments.length < 2
    )
      return;
    const isPath =
      ts.isStringLiteralLike(n.arguments[0]) &&
      n.arguments[0].text.startsWith("/");
    const isVerb = /^(get|post|put|patch|delete)$/.test(n.expression.name.text);
    const isServer = /^(app|router|server|fastify|\w+Router)$/.test(
      n.expression.expression.getText(),
    );
    if (isPath && isVerb && isServer) found = true;
  });
  return found;
}

export const maxDepth = defineRule({
  id: "inheritance/max-depth",
  description:
    "Inheritance chains stay short (library classes are not counted)",
  severity: "warn",
  options: { max: 2 },
  create: ({ options, report }) => ({
    class(c) {
      const chain = c.ancestors.map((a) => a.name);
      if (chain.length > options.max)
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} has ${chain.length} levels above it (max ${options.max}): ${chain.join(" > ")}. Hold a helper object instead of adding a level`,
        );
    },
  }),
});

export const noInstanceofChain = defineRule({
  id: "polymorphism/no-instanceof-chain",
  description:
    "Behaviour is chosen by overriding, not by testing classes one by one",
  severity: "warn",
  options: { max: 2, maxOwn: 1 },
  create({ options, project, report }) {
    /** `x instanceof A`, `x.constructor.name === 'A'` or `'a' in x`, as { value: x, name: A }. */
    const classTest = (e: ts.Expression) => {
      if (
        ts.isBinaryExpression(e) &&
        e.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
      ) {
        return {
          value: e.left.getText(),
          name: e.right.getText(),
          isOwn: project.declarationsOf(e.right).some((d) => project.isOwn(d)),
        };
      }
      if (
        ts.isBinaryExpression(e) &&
        e.operatorToken.kind === ts.SyntaxKind.InKeyword
      )
        return {
          value: e.right.getText(),
          name: e.left.getText(),
          isOwn: false,
        };
      const sides = equality(e);
      return sides?.left.getText().endsWith(".constructor.name")
        ? {
            value: sides.left.getText(),
            name: sides.right.getText(),
            isOwn: true,
          }
        : undefined;
    };
    return {
      node(node) {
        if (!ts.isBlock(node) && !ts.isSourceFile(node)) return;
        const tests = new Map<
          string,
          { at: ts.Node; names: string[]; allOwn: boolean }
        >();
        for (const { test } of branchesIn(node)) {
          const found = classTest(test);
          if (!found || /(Error|Exception)$/.test(found.name)) continue; // sorting errors by class is how catch works
          const group = tests.get(found.value) ?? {
            at: test,
            names: [],
            allOwn: true,
          };
          tests.set(found.value, {
            at: group.at,
            names: [...group.names, found.name],
            allOwn: group.allOwn && found.isOwn,
          });
        }
        for (const { at, names, allOwn } of tests.values()) {
          // Two of the project's own classes are enough: they can be given a method. Built-in ones can't.
          if (names.length > (allOwn ? options.maxOwn : options.max))
            report(
              at,
              names.join(),
              `Tests ${names.length} classes in a row (${names.join(", ")}). Give them a shared method instead`,
            );
        }
      },
    };
  },
});

const HELPER =
  /(Logger|Utils?|Helper|Client|Connection|Database|Engine|Service|Repository|Mailer|Cache|Storage|Queue|Config|Printer|Formatter)$/;

export const noExtendsForReuse = defineRule({
  id: "inheritance/no-extends-for-reuse",
  description: "A class does not extend a helper only to use its methods",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      const kind = c.base?.name.match(HELPER)?.[1];
      if (kind && !c.name.endsWith(kind))
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} extends ${c.base?.name}, but it isn't a kind of ${kind}. Keep one in a private field instead`,
        );
    },
  }),
});

const BUILT_IN = new Set([
  "Array",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Date",
  "Promise",
]);

export const noBuiltInExtends = defineRule({
  id: "inheritance/no-built-in-extends",
  description:
    "A class holds a collection instead of extending Array, Map or Set",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      const parent = c.node.heritageClauses?.find(
        (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
      )?.types[0].expression;
      if (!parent || !BUILT_IN.has(parent.getText()) || project.classOf(parent))
        return;
      report(
        c.node.name ?? c.node,
        c.name,
        `${c.name} extends ${parent.getText()}, so callers get all its methods too. Keep the ${parent.getText()} in a private field`,
      );
    },
  }),
});

export const noBypassedCheck = defineRule({
  id: "encapsulation/no-bypassed-check",
  description:
    "A field that a method checks before writing is not also writable from outside",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return;
      const reported = new Set<string>();
      for (const m of c.methods) {
        let throws = false;
        walk(m.body, (n) => {
          if (ts.isThrowStatement(n)) throws = true;
        });
        if (!throws) continue;
        for (const { target, kind } of writesIn(m.body)) {
          const name = target.name.text;
          const field = c.openField(name);
          const isOpen = field
            ? kind === "collection" ||
              !hasModifier(field, ts.SyntaxKind.ReadonlyKeyword)
            : isPlainJsField(c, target.name);
          if (!isOnThis(target) || !isOpen || reported.has(name)) continue;
          reported.add(name);
          report(
            field?.name ?? target.name,
            `${c.name}.${name}`,
            `${c.name}.${m.name} checks before it changes ${name}, but anyone can change ${name} directly. Make it private with a getter`,
          );
        }
      }
    },
  }),
});

/** In JavaScript a field can exist only through `this.x = …`. */
function isPlainJsField(c: ClassModel, name: ts.MemberName) {
  const inJs = /\.[cm]?jsx?$/.test(c.node.getSourceFile().fileName);
  return (
    inJs &&
    !ts.isPrivateIdentifier(name) &&
    !name.text.startsWith("_") &&
    !c.declares(name.text)
  );
}

export const noOutsideWrite = defineRule({
  id: "encapsulation/no-outside-write",
  description: "Code outside a class does not change that class's fields",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      for (const { target } of writesIn(file)) {
        if (
          isOnThis(target) ||
          target.expression.kind === ts.SyntaxKind.SuperKeyword
        )
          continue;
        const owner = project
          .typeOf(target.expression)
          .getSymbol()
          ?.declarations?.find(ts.isClassDeclaration);
        if (
          !owner ||
          !project.isOwn(owner) ||
          ts.findAncestor(target, ts.isClassDeclaration) === owner
        )
          continue;
        const c = new ClassModel(owner, project);
        // Data classes have no rules to protect, and frameworks set the inputs of components.
        const hasBehaviour = c.methods.some((m) =>
          ts.isMethodDeclaration(m.node),
        );
        const isField = c.openField(target.name.text) !== undefined;
        if (c.isView || !hasBehaviour || !isField) continue;
        report(
          target,
          `${c.name}.${target.name.text}`,
          `This changes ${c.name}.${target.name.text} from outside. Give ${c.name} a method that does it`,
        );
      }
    },
  }),
});

export const noLeakedCollection = defineRule({
  id: "encapsulation/no-leaked-collection",
  description:
    "A private array, Map or Set is not handed out for others to change",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return; // the template reads through these getters
      const hasSetter = (name: string) =>
        c.node.members.some(
          (m) => ts.isSetAccessor(m) && m.name.getText() === name,
        );
      const isCollection = (f: ts.PropertyDeclaration) =>
        (f.initializer &&
          (ts.isArrayLiteralExpression(f.initializer) ||
            (ts.isNewExpression(f.initializer) &&
              /^(Array|Map|Set)$/.test(f.initializer.expression.getText())))) ||
        (f.type &&
          (ts.isArrayTypeNode(f.type) ||
            /^(Array|Map|Set)</.test(f.type.getText())));
      const isHidden = (f: ts.PropertyDeclaration) =>
        ts.isPrivateIdentifier(f.name) ||
        hasModifier(f, ts.SyntaxKind.PrivateKeyword);
      const hidden = new Set(
        c.node.members
          .filter(ts.isPropertyDeclaration)
          .filter((f) => isHidden(f) && isCollection(f))
          .map((f) => f.name.getText()),
      );
      for (const m of c.methods) {
        if (
          !hidden.size ||
          !ts.isBlock(m.body) ||
          ts.isPrivateIdentifier(m.node.name) ||
          hasModifier(m.node, ts.SyntaxKind.PrivateKeyword)
        )
          continue;
        const returnType =
          ts.isMethodDeclaration(m.node) || ts.isAccessor(m.node)
            ? m.node.type
            : undefined;
        if (hasSetter(m.name)) continue; // it can be replaced from outside anyway
        if (/^(readonly\s|Readonly)/.test(returnType?.getText() ?? ""))
          continue;
        const last = m.body.statements.at(-1);
        const value = last && ts.isReturnStatement(last) && last.expression;
        if (
          !value ||
          !ts.isPropertyAccessExpression(value) ||
          value.expression.kind !== ts.SyntaxKind.ThisKeyword ||
          !hidden.has(value.name.text)
        )
          continue;
        report(
          m.node.name,
          `${c.name}.${m.name}`,
          `${c.name}.${m.name} returns the private ${value.name.text} itself, so callers can change it. Return a copy or a readonly type`,
        );
      }
    },
  }),
});
