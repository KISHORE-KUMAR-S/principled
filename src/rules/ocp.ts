import ts from 'typescript';
import { defineRule } from '../types.ts';

export const noScatteredSwitch = defineRule({
  id: 'ocp/no-scattered-switch',
  description: 'The same set of cases is not switched on in many places',
  severity: 'warn',
  options: { maxSwitches: 2, minCases: 3 },
  create({ options, project, report }) {
    const byType = new Map<string, ts.SwitchStatement[]>();
    return {
      node(node) {
        if (!ts.isSwitchStatement(node)) return;
        const cases = node.caseBlock.clauses.filter(ts.isCaseClause);
        if (cases.length < options.minCases) return;
        const type = project.typeOf(node.expression);
        const members = (type.isUnion() ? type.types : []).filter((t) => t.flags & ts.TypeFlags.Literal);
        if (members.length < options.minCases) return;
        const key = members.map((t) => project.typeName(t)).sort().join(' | ');
        byType.set(key, [...(byType.get(key) ?? []), node]);
      },
      finish() {
        for (const [key, nodes] of byType) {
          if (nodes.length <= options.maxSwitches) continue;
          const others = nodes.slice(1).map((n) => {
            const file = n.getSourceFile();
            return `${project.relative(file.fileName)}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
          });
          report(nodes[0], key, `${nodes.length} switches use the same cases, so a new case means editing all of them. Keep one table or class per case. Also at ${others.join(', ')}`);
        }
      },
    };
  },
});

export const noTypeChain = defineRule({
  id: 'ocp/no-type-chain',
  description: 'Behaviour for each kind of thing is not one long if/else chain on its name',
  severity: 'warn',
  options: { max: 3, ignore: '(key|code)$' },
  create: ({ options, report }) => ({
    node(node) {
      if (!ts.isIfStatement(node) || (ts.isIfStatement(node.parent) && node.parent.elseStatement === node)) return;
      const names = new Map<string, string[]>(); // compared value -> names it is compared with
      for (let n: ts.Statement | undefined = node; n && ts.isIfStatement(n); n = n.elseStatement) {
        const e = n.expression;
        if (!ts.isBinaryExpression(e) || !ts.isStringLiteralLike(e.right)) continue;
        if (![ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(e.operatorToken.kind)) continue;
        names.set(e.left.getText(), [...(names.get(e.left.getText()) ?? []), e.right.text]);
      }
      for (const [value, list] of names) {
        if (list.length > options.max && !new RegExp(options.ignore).test(value)) {
          report(node, `${value}: ${list.join()}`, `${list.length} branches on ${value}, so a new kind means editing this function. Use a lookup or one class per kind`);
        }
      }
    },
  }),
});
