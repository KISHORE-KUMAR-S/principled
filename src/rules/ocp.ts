import ts from "typescript";
import { branchesIn, equality, walk } from "../ast.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

export const noScatteredSwitch = defineRule({
  id: "ocp/no-scattered-switch",
  description: "The same set of cases is not switched on in many places",
  severity: "warn",
  options: { maxSwitches: 2, minCases: 3 },
  create({ options, project, report }) {
    const byType = new Map<string, ts.SwitchStatement[]>();
    return {
      node(node) {
        if (!ts.isSwitchStatement(node)) return;
        const cases = node.caseBlock.clauses.filter(ts.isCaseClause);
        if (cases.length < options.minCases) return;
        const type = project.typeOf(node.expression);
        const members = (type.isUnion() ? type.types : []).filter(
          (t) => t.flags & ts.TypeFlags.Literal,
        );
        if (members.length < options.minCases) return;
        const key = members
          .map((t) => project.typeName(t))
          .sort()
          .join(" | ");
        byType.set(key, [...(byType.get(key) ?? []), node]);
      },
      finish() {
        for (const [key, nodes] of byType) {
          if (nodes.length <= options.maxSwitches) continue;
          const others = nodes.slice(1).map((n) => {
            const file = n.getSourceFile();
            return `${project.relative(file.fileName)}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
          });
          report(
            nodes[0],
            key,
            `${nodes.length} switches use the same cases, so a new case means editing all of them. Keep one table or class per case. Also at ${others.join(", ")}`,
          );
        }
      },
    };
  },
});

/** A name that says which kind of thing it is, so each value tends to bring its own behaviour. */
const KIND_NAME =
  /(type|kind|category|channel|method|format|provider|role|tier|level|plan|shape|strategy)$/i;

/** More than handing back a fixed value: such a lookup is fine to extend in place. */
function doesWork(node: ts.Node) {
  let works = false;
  walk(node, (n) => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) works = true;
    if (
      ts.isBinaryExpression(n) &&
      [
        ts.SyntaxKind.AsteriskToken,
        ts.SyntaxKind.SlashToken,
        ts.SyntaxKind.PlusToken,
        ts.SyntaxKind.MinusToken,
      ].includes(n.operatorToken.kind)
    )
      works = true;
  });
  return works;
}

export const noTypeChain = defineRule({
  id: "ocp/no-type-chain",
  description:
    "Behaviour for each kind of thing is not one long if/else or switch on its name",
  severity: "warn",
  options: { max: 3, maxKinds: 2, ignore: "(key|code)$" },
  create({ options, project, report }) {
    const check = (
      node: ts.Node,
      value: ts.Expression,
      bodies: ts.Node[],
      isSwitch: boolean,
    ) => {
      const name = value.getText();
      if (new RegExp(options.ignore).test(name)) return;
      // Narrowing a union of object types is how TypeScript models alternatives, for example a reducer's action.
      if (
        ts.isPropertyAccessExpression(value) &&
        project.typeOf(value.expression).isUnion()
      )
        return;
      const isKind =
        KIND_NAME.test(name) &&
        bodies.filter(doesWork).length > options.maxKinds;
      if (isKind || (!isSwitch && bodies.length > options.max)) {
        report(
          node,
          `${name} (${bodies.length})`,
          `${bodies.length} branches on ${name}, so a new kind means editing this code. Use a lookup or one class per kind`,
        );
      }
    };
    return {
      node(node) {
        if (ts.isSwitchStatement(node)) {
          const cases = node.caseBlock.clauses
            .filter(ts.isCaseClause)
            .filter(
              (c) =>
                ts.isStringLiteralLike(c.expression) ||
                ts.isPropertyAccessExpression(c.expression),
            );
          check(
            node,
            node.expression,
            cases.filter((c) => c.statements.length > 0),
            true,
          );
        }
        if (!ts.isBlock(node) && !ts.isSourceFile(node)) return;
        const chains = new Map<
          string,
          { value: ts.Expression; bodies: ts.Node[] }
        >();
        for (const { test, body } of branchesIn(node)) {
          const sides = equality(test);
          if (
            !sides ||
            !(
              ts.isStringLiteralLike(sides.right) ||
              isEnumMember(sides.right, project)
            )
          )
            continue;
          const key = sides.left.getText();
          chains.set(key, {
            value: sides.left,
            bodies: [...(chains.get(key)?.bodies ?? []), body],
          });
        }
        for (const { value, bodies } of chains.values())
          check(value, value, bodies, false);
      },
    };
  },
});

function isEnumMember(node: ts.Expression, project: Project) {
  return (
    ts.isPropertyAccessExpression(node) &&
    project.declarationsOf(node.name).some(ts.isEnumMember)
  );
}
