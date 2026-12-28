import ts from 'typescript';
import { HOOKS, doesNothing, onlyThrows, walk } from '../ast.ts';
import type { ClassModel } from '../class-model.ts';
import { defineRule } from '../types.ts';

const inherited = (c: ClassModel, name: string) => c.ancestors.map((a) => a.method(name)).find(Boolean);

export const noRefusedOverride = defineRule({
  id: 'lsp/no-refused-override',
  description: 'A subclass does not switch off a method it inherits',
  severity: 'error',
  options: {},
  create: ({ report }) => ({
    class(c) {
      for (const m of c.methods) {
        if (HOOKS.has(m.name) || !ts.isBlock(m.body)) continue;
        const base = inherited(c, m.name);
        if (!base || !ts.isBlock(base.body) || doesNothing(base.body) || onlyThrows(base.body)) continue;
        if (onlyThrows(m.body) || doesNothing(m.body)) {
          report(m.node.name, `${c.name}.${m.name}`, `${c.name}.${m.name} ${onlyThrows(m.body) ? 'only throws' : 'does nothing'}, so ${c.name} can't stand in for its base class. Move the method out of the base class, or stop extending it`);
        }
      }
    },
  }),
});

export const callSuperHook = defineRule({
  id: 'lsp/call-super-hook',
  description: 'An overridden Angular lifecycle hook calls the inherited one',
  severity: 'error',
  options: {},
  create: ({ report }) => ({
    class(c) {
      for (const m of c.methods) {
        const base = HOOKS.has(m.name) && inherited(c, m.name);
        if (!base || !ts.isBlock(base.body) || base.body.statements.length === 0) continue;
        let calls = false;
        walk(m.body, (n) => {
          if (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword && n.name.text === m.name) calls = true;
        });
        if (!calls) report(m.node.name, `${c.name}.${m.name}`, `${c.name}.${m.name} never calls super.${m.name}(), so the base class's work is skipped. Call it first`);
      }
    },
  }),
});
