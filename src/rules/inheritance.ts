import ts from "typescript";
import { isOnThis, some, walk, writesIn } from "../ast.ts";
import type { ClassModel, Method } from "../class-model.ts";
import { defineRule } from "../types.ts";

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

const HELPER =
  /(Logger|Utils?|Helper|Client|Connection|Database|Engine|Service|Repository|Mailer|Cache|Storage|Queue|Config|Printer|Formatter)$/;

const TOOL = /(er|or)$/;
const NOT_A_TOOL =
  /(User|Member|Customer|Order|Player|Folder|Layer|Character|Container|Error|Controller|Paper|Computer|Teacher|Worker|Number|Owner|Manager|Letter|Power|Tower|Trailer|Vector|Color|Offer|Floor|Door|Motor|Doctor|Driver|Author|Editor|Sensor|Visitor|Actor|Paper|Water|Chapter|Server)$/;

/** Uses what it inherits, adds nothing to it, and isn't named as a kind of it. */
function usesAsTool(c: ClassModel) {
  const { base } = c;
  if (
    !base ||
    /^(Base|Abstract)|Base$/.test(base.name) ||
    !TOOL.test(base.name) ||
    NOT_A_TOOL.test(base.name)
  )
    return false;
  if (
    base.node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword)
  )
    return false;
  const lastWord = base.name.match(/[A-Z][a-z]*$/)?.[0] ?? base.name;
  const inherited = new Set(base.methods.map((m) => m.name));
  if (c.name.includes(lastWord) || c.methods.some((m) => inherited.has(m.name)))
    return false;
  return c.methods.some((m) =>
    some(
      m.body,
      (n) =>
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        isOnThis(n.expression) &&
        inherited.has(n.expression.name.text),
    ),
  );
}

export const noExtendsForReuse = defineRule({
  id: "inheritance/no-extends-for-reuse",
  description: "A class does not extend a helper only to use its methods",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isEntity && c.base?.hasDecoratedMembers) return;
      const kind = c.base?.name.match(HELPER)?.[1];
      if (c.base && !kind && usesAsTool(c)) {
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} extends ${c.base.name} only to call its methods. Keep one in a private field instead`,
        );
      }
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

export const noComponentInheritance = defineRule({
  id: "inheritance/no-component-inheritance",
  description: "React components are combined, not extended from each other",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      const isReact = c.ancestors.some((a) =>
        a.node.heritageClauses?.some((h) =>
          /^(React\.)?(Pure)?Component$/.test(h.types[0].expression.getText()),
        ),
      );
      if (isReact)
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} extends another component, ${c.base?.name}. Render ${c.base?.name} inside it and pass props or children, or share the logic in a hook`,
        );
    },
  }),
});

const callsTo = (m: Method, on: ts.SyntaxKind) => {
  const names = new Set<string>();
  walk(m.body, (n) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.expression.kind === on
    )
      names.add(n.expression.name.text);
  });
  return names;
};

export const noFragileOverride = defineRule({
  id: "inheritance/no-fragile-override",
  description:
    "Two overrides do not both count the same thing when one inherited method calls the other",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      const adjusted = (m: Method) =>
        new Set(
          writesIn(m.body)
            .filter((w) => isOnThis(w.target) && w.kind !== "replace")
            .map((w) => w.target.name.text),
        );
      for (const outer of c.methods) {
        const inherited = c.base?.method(outer.name);
        if (
          !inherited ||
          !callsTo(outer, ts.SyntaxKind.SuperKeyword).has(outer.name)
        )
          continue;
        for (const name of callsTo(inherited, ts.SyntaxKind.ThisKeyword)) {
          const inner = name !== outer.name && c.method(name);
          const twice =
            inner &&
            [...adjusted(outer)].find((field) => adjusted(inner).has(field));
          if (twice)
            report(
              outer.node.name,
              `${c.name}.${outer.name}`,
              `The inherited ${outer.name} already calls ${name}, so ${twice} is changed twice. Wrap a ${c.base?.name} instead of extending it`,
            );
        }
      }
    },
  }),
});

export const noExtendsForFields = defineRule({
  id: "inheritance/no-extends-for-fields",
  description:
    "An interface does not extend another thing only to copy its fields",
  severity: "warn",
  options: {},
  create({ project, report }) {
    const words = (name: string) => name.match(/[A-Z][a-z]+/g) ?? [name];
    return {
      node(node) {
        // return { ...account, payeeIban }, where the result extends the type of account
        if (!ts.isObjectLiteralExpression(node)) return;
        const fn = ts.findAncestor(node, ts.isFunctionLike);
        const type =
          fn?.type &&
          ts.isTypeReferenceNode(fn.type) &&
          fn.type.typeName.getText() === "Promise"
            ? fn.type.typeArguments?.[0]
            : fn?.type;
        const result = project
          .declarationsOf(type)
          .filter(ts.isInterfaceDeclaration)
          .find((d) => project.isOwn(d));
        const parents =
          result?.heritageClauses
            ?.flatMap((h) => [...h.types])
            .flatMap((t) => project.declarationsOf(t.expression)) ?? [];
        for (const p of node.properties) {
          if (!result || !ts.isSpreadAssignment(p)) continue;
          const parent = project
            .typeOf(p.expression)
            .getSymbol()
            ?.declarations?.filter(ts.isInterfaceDeclaration)
            .find((d) => parents.includes(d));
          if (
            !parent ||
            words(parent.name.text).some((w) =>
              words(result.name.text).includes(w),
            )
          )
            continue;
          report(
            result.name,
            result.name.text,
            `${result.name.text} is not a kind of ${parent.name.text}, it belongs to one. Give it a field that holds the ${parent.name.text}`,
          );
        }
      },
    };
  },
});
