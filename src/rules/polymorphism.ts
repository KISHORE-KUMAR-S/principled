import ts from "typescript";
import { branchesIn, equality } from "../ast.ts";
import { defineRule } from "../types.ts";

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
      ) {
        const type = project.typeOf(e.right);
        const isOwn =
          type.isUnion() &&
          type.types.every((t) =>
            t
              .getSymbol()
              ?.declarations?.some(
                (d) => ts.isClassDeclaration(d) && project.isOwn(d),
              ),
          );
        return { value: e.right.getText(), name: e.left.getText(), isOwn };
      }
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
