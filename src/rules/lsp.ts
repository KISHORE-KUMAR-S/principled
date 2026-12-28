import ts from "typescript";
import {
  HOOKS,
  doesNothing,
  isOnThis,
  onlyThrows,
  walk,
  writesIn,
} from "../ast.ts";
import type { ClassModel, Method } from "../class-model.ts";
import { defineRule } from "../types.ts";

const inherited = (c: ClassModel, name: string) =>
  c.ancestors.map((a) => a.method(name)).find(Boolean);

function returnsNull(body: ts.Block) {
  const [only, ...rest] = body.statements;
  return (
    rest.length === 0 &&
    only !== undefined &&
    ts.isReturnStatement(only) &&
    only.expression?.kind === ts.SyntaxKind.NullKeyword
  );
}

const callsSuper = (m: Method) => {
  let calls = false;
  walk(m.body, (n) => {
    if (
      ts.isPropertyAccessExpression(n) &&
      n.expression.kind === ts.SyntaxKind.SuperKeyword &&
      n.name.text === m.name
    )
      calls = true;
  });
  return calls;
};

export const noRefusedOverride = defineRule({
  id: "lsp/no-refused-override",
  description: "A subclass does not switch off a method it inherits",
  severity: "error",
  options: {},
  create: ({ report }) => ({
    class(c) {
      for (const m of c.methods) {
        if (HOOKS.has(m.name) || !ts.isBlock(m.body)) continue;
        const base = inherited(c, m.name);
        const isPlaceholder =
          base &&
          ts.isBlock(base.body) &&
          (doesNothing(base.body) || onlyThrows(base.body));
        const refuses =
          onlyThrows(m.body) &&
          c.ancestors.some((a) => a.declares(m.name)) &&
          !(base && ts.isBlock(base.body) && onlyThrows(base.body));
        const ignores =
          base !== undefined &&
          !isPlaceholder &&
          (doesNothing(m.body) || returnsNull(m.body));
        if (refuses || ignores) {
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} ${refuses ? "only throws" : "does nothing"}, so ${c.name} can't stand in for its base class. Move the method out of the base class, or stop extending it`,
          );
        }
      }
    },
  }),
});

export const callSuperHook = defineRule({
  id: "lsp/call-super-hook",
  description: "An overridden Angular lifecycle hook calls the inherited one",
  severity: "error",
  options: {},
  create: ({ report }) => ({
    class(c) {
      for (const m of c.methods) {
        const base = HOOKS.has(m.name) && inherited(c, m.name);
        if (
          !base ||
          !ts.isBlock(base.body) ||
          base.body.statements.length === 0
        )
          continue;
        if (!callsSuper(m))
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} never calls super.${m.name}(), so the base class's work is skipped. Call it first`,
          );
      }
    },
  }),
});

export const noStricterOverride = defineRule({
  id: "lsp/no-stricter-override",
  description:
    "An overriding method accepts everything the inherited one accepts",
  severity: "warn",
  options: {},
  create({ report }) {
    const throwsSometimes = (m: Method) => {
      let found = false;
      walk(m.body, (n) => {
        if (
          ts.isThrowStatement(n) &&
          ts.findAncestor(n, (a) => a === m.body || ts.isIfStatement(a)) !==
            m.body
        )
          found = true;
      });
      return found;
    };
    return {
      class(c) {
        for (const m of c.methods) {
          const base = inherited(c, m.name);
          if (
            !base ||
            !ts.isBlock(base.body) ||
            doesNothing(base.body) ||
            onlyThrows(base.body)
          )
            continue;
          let baseThrows = false;
          walk(base.body, (n) => {
            if (ts.isThrowStatement(n)) baseThrows = true;
          });
          if (!baseThrows && throwsSometimes(m))
            report(
              m.node.name,
              `${c.name}.${m.name}`,
              `${c.name}.${m.name} throws where the inherited method never does, so code written for the base class can break. Keep the same rules in both`,
            );
        }
      },
    };
  },
});

export const noSurprisingOverride = defineRule({
  id: "lsp/no-surprising-override",
  description:
    "An overriding method does not also change inherited state that the original leaves alone",
  severity: "warn",
  options: {},
  create({ report }) {
    const changed = (m: Method) =>
      new Set(
        writesIn(m.body)
          .filter((w) => isOnThis(w.target))
          .map((w) => w.target.name.text),
      );
    return {
      class(c) {
        for (const m of c.methods) {
          const base = inherited(c, m.name);
          if (!base) continue;
          const expected = changed(base);
          const inheritedState = new Set(
            c.ancestors.flatMap((a) =>
              a.methods.flatMap((x) => [...changed(x)]),
            ),
          );
          const extra = [...changed(m)].filter(
            (name) => inheritedState.has(name) && !expected.has(name),
          );
          if (expected.size && extra.length)
            report(
              m.node.name,
              `${c.name}.${m.name}`,
              `${c.name}.${m.name} also changes ${extra.join(" and ")}, which the inherited method leaves alone. Don't extend a class whose rules differ`,
            );
        }
      },
    };
  },
});
