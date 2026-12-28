import ts from "typescript";
import { ClassModel } from "../class-model.ts";
import { outsideSystems } from "../packages.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

const COLLABORATOR =
  /(Service|Repository|Store|Controller|Manager|Gateway|Client|Mailer|Notifier|Sender|Publisher|Adapter|Provider|Logger|Api|Dao|Database|Connection|Storage|Queue)$/;

/** `return new X()`, also through `a ? new X() : …` and `x ?? new X()`. */
function isHandedOut(node: ts.Node): boolean {
  const { parent } = node;
  if (
    ts.isReturnStatement(parent) ||
    (ts.isArrowFunction(parent) && parent.body === node)
  )
    return true;
  return (
    (ts.isConditionalExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isBinaryExpression(parent)) &&
    isHandedOut(parent)
  );
}

export const noNewService = defineRule({
  id: "dip/no-new-service",
  description: "A class is given its services, it does not create them",
  severity: "error",
  options: { allowIn: "(Factory|Container|Module)$" },
  create: ({ options, project, report }) => ({
    node(node) {
      if (!ts.isNewExpression(node)) return;
      const declaration = project.classOf(node.expression);
      if (!declaration) return;
      const target = new ClassModel(declaration, project);
      const owner = ts.findAncestor(node, ts.isClassDeclaration);
      // A factory next to the class it makes is the right place for `new`.
      if (
        declaration.getSourceFile() === node.getSourceFile() &&
        (!owner || isHandedOut(node))
      )
        return;
      // Without a framework, code outside classes is where the app gets wired together.
      if (
        !target.isInjectable &&
        !(
          owner &&
          (target.isService ||
            COLLABORATOR.test(target.name) ||
            outsideSystems(declaration, project).size > 0)
        )
      )
        return;
      if (owner && new RegExp(options.allowIn).test(owner.name?.text ?? ""))
        return;
      if (
        ts.findAncestor(
          node,
          (n) =>
            ts.isPropertyAssignment(n) && n.name.getText() === "useFactory",
        )
      )
        return;
      report(
        node,
        target.name,
        `${target.name} is a service. Pass it in instead of creating it with new`,
      );
    },
  }),
});

const inside = (file: string, folder: string) =>
  file.startsWith(folder.replace(/\/*$/, "/"));

/** Calls back with (node, from, to, specifier) for every import that stays inside the project. */
type ImportVisitor = (
  node: ts.Node,
  from: string,
  to: string,
  specifier: string,
) => void;

const eachImport =
  (project: Project, visit: ImportVisitor) => (file: ts.SourceFile) => {
    const from = project.relative(file.fileName);
    for (const { node, specifier } of project.importsOf(file)) {
      const to = project.resolveImport(specifier, file.fileName);
      if (to) visit(node, from, to, specifier);
    }
  };

export const importBoundaries = defineRule<{
  forbid: { from: string; to: string }[];
}>({
  id: "dip/import-boundaries",
  description:
    "One folder does not import from another (does nothing until you set `forbid`)",
  severity: "error",
  options: { forbid: [] },
  create: ({ options, project, report }) => ({
    file: eachImport(project, (node, from, to, specifier) => {
      const banned = options.forbid.find(
        (f) => inside(from, f.from) && inside(to, f.to),
      );
      if (banned)
        report(
          node,
          to,
          `${banned.from} must not import from ${banned.to} (${specifier}). Move the shared code down, or pass it in`,
        );
    }),
  }),
});

export const isolatedFolders = defineRule<{ folders: string[] }>({
  id: "dip/isolated-folders",
  description:
    "Features side by side do not import from each other (does nothing until you set `folders`)",
  severity: "warn",
  options: { folders: [] },
  create: ({ options, project, report }) => ({
    file: eachImport(project, (node, from, to, specifier) => {
      for (const parent of options.folders) {
        if (!inside(from, parent) || !inside(to, parent)) continue;
        const child = (f: string) =>
          f.slice(parent.replace(/\/*$/, "/").length).split("/")[0];
        if (child(from) !== child(to))
          report(
            node,
            to,
            `${child(from)} must not import from its sibling ${child(to)} (${specifier}). Move what both need into a shared folder`,
          );
      }
    }),
  }),
});
