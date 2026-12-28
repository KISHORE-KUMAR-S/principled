import ts from "typescript";
import { doesNothing, isMethodMember, onlyThrows } from "../ast.ts";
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
