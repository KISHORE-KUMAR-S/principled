import ts from 'typescript';
import { defineRule } from '../types.ts';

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
