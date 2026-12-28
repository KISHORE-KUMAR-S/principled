import ts from "typescript";
import {
  doesNothing,
  isMethodMember,
  namedFunctions,
  onlyThrows,
  some,
  walk,
} from "../ast.ts";
import { defineRule } from "../types.ts";

export const maxInterfaceMethods = defineRule({
  id: "isp/max-interface-methods",
  description:
    "An interface asks for few methods (data fields are not counted)",
  severity: "warn",
  options: { max: 10 },
  create: ({ options, report }) => ({
    node(node) {
      if (!ts.isInterfaceDeclaration(node)) return;
      const count = node.members.filter(isMethodMember).length;
      if (count > options.max)
        report(
          node.name,
          node.name.text,
          `${node.name.text} has ${count} methods (max ${options.max}). Split it by who uses them`,
        );
    },
  }),
});

export const noEmptyImplementation = defineRule({
  id: "isp/no-empty-implementation",
  description: "A class can really do everything its interfaces ask for",
  severity: "warn",
  options: { allowClasses: "^(Noop|Null|Fake|Mock|Stub)" },
  create: ({ options, project, report }) => ({
    class(c) {
      if (new RegExp(options.allowClasses).test(c.name)) return;
      const types =
        c.node.heritageClauses?.find(
          (h) => h.token === ts.SyntaxKind.ImplementsKeyword,
        )?.types ?? [];
      for (const type of types) {
        const contract = project
          .declarationsOf(type.expression)
          .filter(ts.isInterfaceDeclaration)
          .find((d) => project.isOwn(d));
        if (!contract) continue;
        for (const member of contract.members.filter(
          (m) => isMethodMember(m) && !m.questionToken,
        )) {
          const m = c.method(member.name?.getText() ?? "");
          if (
            !m ||
            !ts.isBlock(m.body) ||
            !(doesNothing(m.body) || onlyThrows(m.body))
          )
            continue;
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} ${onlyThrows(m.body) ? "only throws" : "does nothing"}, so ${contract.name.text} asks for more than ${c.name} can do. Split the interface`,
          );
        }
      }
    },
  }),
});

export const maxProps = defineRule({
  id: "isp/max-props",
  description:
    "A React component asks for few props (inherited HTML props are not counted)",
  severity: "warn",
  options: { max: 12 },
  create: ({ options, report }) => ({
    function(f) {
      if (f.isComponent && f.propCount > options.max)
        report(
          f.nameNode,
          f.name,
          `${f.name} takes ${f.propCount} props (max ${options.max}). Split it, or pass children`,
        );
    },
  }),
});

export const noWideDependency = defineRule({
  id: "isp/no-wide-dependency",
  description:
    "A function does not ask for a large interface to use a small part of it",
  severity: "warn",
  options: { minMethods: 7, minShare: 0.25 },
  create: ({ options, project, report }) => ({
    file(file) {
      for (const f of namedFunctions(file)) {
        for (const p of f.parameters) {
          const contract = project
            .declarationsOf(p.type)
            .filter(ts.isInterfaceDeclaration)
            .find((d) => project.isOwn(d));
          const total = contract?.members.filter(isMethodMember).length ?? 0;
          if (
            !contract ||
            total < options.minMethods ||
            !ts.isIdentifier(p.name)
          )
            continue;
          const name = p.name.text;
          const used = new Set<string>();
          let escapes = false;
          walk(f.body, (n) => {
            if (
              !ts.isIdentifier(n) ||
              n.text !== name ||
              (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)
            )
              return;
            if (ts.isPropertyAccessExpression(n.parent))
              used.add(n.parent.name.text);
            else escapes = true;
          });
          if (!escapes && used.size && used.size / total <= options.minShare) {
            report(
              p,
              `${f.name}(${name})`,
              `${f.name} uses ${used.size} of the ${total} methods of ${contract.name.text}. Ask only for what it uses, for example with a smaller interface or Pick`,
            );
          }
        }
      }
    },
  }),
});

const isFiller = (e: ts.Expression) =>
  e.kind === ts.SyntaxKind.NullKeyword ||
  (ts.isStringLiteralLike(e) && e.text === "") ||
  (ts.isArrayLiteralExpression(e) && !e.elements.length) ||
  (ts.isNumericLiteral(e) && e.text === "0");

/** `<Card item={{ … }} />`, also through `const item = { … }`. */
function isGivenToComponent(node: ts.ObjectLiteralExpression) {
  if (ts.isJsxExpression(node.parent)) return true;
  const { parent } = node;
  const scope = ts.findAncestor(node, ts.isBlock);
  if (!ts.isVariableDeclaration(parent) || !scope) return false;
  return some(
    scope,
    (n) =>
      ts.isJsxExpression(n) &&
      n.expression?.getText() === parent.name.getText(),
  );
}

export const noFillerObject = defineRule({
  id: "isp/no-filler-object",
  description:
    "Callers do not make up empty values to satisfy a type that asks for too much",
  severity: "warn",
  options: { max: 3 },
  create: ({ options, report }) => ({
    node(node) {
      if (
        !ts.isObjectLiteralExpression(node) ||
        !ts.findAncestor(node, ts.isFunctionLike)
      )
        return;
      if (!isGivenToComponent(node)) return; // a starting state or a new record is meant to have empty values
      const values = node.properties.flatMap((p) =>
        ts.isPropertyAssignment(p) ? [p.initializer] : [],
      );
      const fillers = values.filter(isFiller).length;
      // An object of only empty values is a blank form. Some real ones among them mean the rest was made up.
      const isReal = (p: ts.ObjectLiteralElementLike) =>
        ts.isShorthandPropertyAssignment(p) ||
        (ts.isPropertyAssignment(p) &&
          (ts.isIdentifier(p.initializer) ||
            ts.isPropertyAccessExpression(p.initializer)));
      const real = node.properties.filter(isReal).length;
      if (
        fillers <= options.max ||
        !real ||
        real >= fillers ||
        node.properties.some(ts.isSpreadAssignment)
      )
        return;
      const variable = ts.isVariableDeclaration(node.parent)
        ? node.parent.name.getText()
        : "object";
      report(
        node,
        variable,
        `${fillers} of these values are made up to fit a type that asks for more than is needed. Let the receiver ask only for what it uses`,
      );
    },
  }),
});
