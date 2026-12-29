import path from "node:path";
import ts from "typescript";
import { ClassModel } from "../class-model.ts";
import { isMethodMember, namedFunctions, some, walk } from "../ast.ts";
import {
  isInfrastructure,
  isTechnology,
  isVendor,
  outsideSystems,
} from "../packages.ts";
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

/** `return local ? new A() : new B()`: picking an implementation is what a factory does. */
const isChoice = (node: ts.Node) =>
  ts.isConditionalExpression(node.parent) && isHandedOut(node);

/** `app.useGlobalPipes(new X())` and `@Param("id", new X())`: how NestJS is given one with its own settings. */
const isNestSetup = ({ parent }: ts.Node) =>
  ts.isCallExpression(parent) &&
  (ts.isDecorator(parent.parent) ||
    (ts.isPropertyAccessExpression(parent.expression) &&
      /^useGlobal(Pipes|Guards|Filters|Interceptors)$/.test(
        parent.expression.name.text,
      )));

/** `given ?? new X()`, `given ? given : new X()` and `constructor(x = new X())`: callers can already pass in another one. */
function isDefault(node: ts.NewExpression, project: Project): boolean {
  const { parent } = node;
  if (ts.isParameter(parent) || ts.isBindingElement(parent)) return true;
  const isOr =
    ts.isBinaryExpression(parent) &&
    [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
      parent.operatorToken.kind,
    );
  const instead = isOr
    ? parent.left
    : ts.isConditionalExpression(parent)
      ? [parent.whenTrue, parent.whenFalse].find((n) => n !== node)
      : undefined;
  return (
    instead !== undefined &&
    partsOf(instead).some((p) => project.declarationsOf(p).some(isGiven))
  );
}

/** `[new Slack(), new Discord()]`: a list of every implementation is where they are put together. */
const isRegistered = ({ parent }: ts.NewExpression) =>
  ts.isArrayLiteralExpression(parent) &&
  parent.elements.filter(ts.isNewExpression).length > 1;

/** A parameter, also when it is taken apart: `({ a }) => …`. */
const isGiven = (declaration: ts.Node): boolean =>
  ts.isParameter(declaration) ||
  (ts.isBindingElement(declaration) && isGiven(declaration.parent.parent));

/** The identifiers and `this` a value is made of, without what its callbacks use later. */
function partsOf(value: ts.Node): ts.Node[] {
  if (ts.isFunctionLike(value)) return [];
  if (ts.isPropertyAccessExpression(value)) return partsOf(value.expression);
  if (ts.isPropertyAssignment(value)) return partsOf(value.initializer);
  if (ts.isIdentifier(value)) return [value];
  const parts: ts.Node[] = [];
  ts.forEachChild(value, (child) => void parts.push(...partsOf(child)));
  return parts;
}

/** Known only once the method runs: its parameters, the item of a loop, and what is worked out from them. */
function isKnownLate(
  name: ts.Node,
  project: Project,
  seen = new Set<ts.Node>(),
): boolean {
  return project.declarationsOf(name).some((d) => {
    if (seen.has(d)) return false;
    seen.add(d);
    if (isGiven(d))
      return !ts.findAncestor(d, (n) => ts.isConstructorDeclaration(n));
    const variable = ts.findAncestor(d, ts.isVariableDeclaration);
    if (!variable || !ts.findAncestor(variable, ts.isFunctionLike))
      return false;
    if (ts.isForOfStatement(variable.parent.parent)) return true;
    return (
      variable.initializer !== undefined &&
      (ts.isAwaitExpression(variable.initializer) ||
        partsOf(variable.initializer).some((p) =>
          isKnownLate(p, project, seen),
        ))
    );
  });
}

/** `() => this.refresh()`, also inside an object of options. */
function callsBack(value: ts.Node): boolean {
  if (ts.isArrowFunction(value))
    return some(value, (n) => n.kind === ts.SyntaxKind.ThisKeyword);
  return (
    ts.isObjectLiteralExpression(value) &&
    value.properties.some(
      (p) => ts.isPropertyAssignment(p) && callsBack(p.initializer),
    )
  );
}

/** `createParser() { return new Parser(); }`: a subclass or a test can replace it. */
const isFactoryMethod = (node: ts.Node) => {
  const method = ts.findAncestor(node, ts.isFunctionLike);
  return (
    method !== undefined &&
    ts.isMethodDeclaration(method) &&
    /^#?(create|make|build|select|choose)([A-Z]|$)/.test(
      method.name.getText(),
    ) &&
    isHandedOut(node)
  );
};

/** `new Tab(this)` is a part of its owner, and `new Reader(path)` needs a value that comes later. Nobody could pass those in. */
const needsItsOwner = (node: ts.NewExpression, project: Project) =>
  (node.arguments ?? []).some(
    (a) =>
      a.kind === ts.SyntaxKind.ThisKeyword ||
      callsBack(a) ||
      partsOf(a).some((p) => isKnownLate(p, project)),
  );

/** `SlackInstallError` is named after a technology, but it only says what went wrong. */
const isError = (node: ts.NewExpression) =>
  /(Error|Exception)$/.test(node.expression.getText());

/** The call that a new object, or a member of it, is passed to: `app.use("/x", new X().router)`. */
function receivingMethod(node: ts.NewExpression): string | undefined {
  let value: ts.Node = node;
  while (ts.isPropertyAccessExpression(value.parent)) value = value.parent;
  const { parent } = value;
  return ts.isCallExpression(parent) &&
    parent.expression !== value &&
    ts.isPropertyAccessExpression(parent.expression)
    ? parent.expression.name.text
    : undefined;
}

/** `router.use("/users", new UserController().router)`: a router is where its controllers are put together. */
const isMounted = (node: ts.NewExpression) =>
  /^(use|route|register|mount)$/.test(receivingMethod(node) ?? "");

/** `new SendMailTask().schedule(…)` is a message for a queue. Something else does the work, later. */
const isQueued = (node: ts.NewExpression) =>
  !COLLABORATOR.test(node.expression.getText()) &&
  ts.isPropertyAccessExpression(node.parent) &&
  ts.isCallExpression(node.parent.parent) &&
  /^(schedule|enqueue|dispatch)([A-Z]|$)/.test(node.parent.name.text);

/** `new Logger("orders")` and `new Logger(Orders.name)`: every class has its own, so nobody can pass in a shared one. */
const isNamedLogger = (node: ts.NewExpression) => {
  const [first] = node.arguments ?? [];
  return (
    /Logger$/.test(node.expression.getText()) &&
    first !== undefined &&
    (ts.isStringLiteralLike(first) ||
      ts.isTemplateExpression(first) ||
      (ts.isPropertyAccessExpression(first) && first.name.text === "name"))
  );
};

/** `config.cache = new RedisCache()`, where `config` is a parameter: this is how a plugin passes it in. */
function isPluggedIn(node: ts.NewExpression, project: Project): boolean {
  const { parent } = node;
  if (!ts.isBinaryExpression(parent) || parent.right !== node) return false;
  let owner: ts.Expression = parent.left;
  if (!ts.isPropertyAccessExpression(owner)) return false;
  while (ts.isPropertyAccessExpression(owner)) owner = owner.expression;
  return project.declarationsOf(owner).some(isGiven);
}

const BROWSER_OR_PROCESS =
  /^(localStorage|sessionStorage|indexedDB|WebSocket|XMLHttpRequest|EventSource|process)$/;

/** A SelectionManager or a job Queue that uses nothing but its own fields: a data structure with a grand name. */
function onlyKeepsState(target: ClassModel, project: Project): boolean {
  if (!/(Manager|Queue|Storage|Provider)$/.test(target.name)) return false;
  if (target.isInjectable || isTechnology(target.name)) return false;
  const { members, heritageClauses } = target.node;
  if (heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword))
    return false;
  if (!members.some(ts.isPropertyDeclaration)) return false;
  const isGivenService = members
    .filter(ts.isConstructorDeclaration)
    .flatMap((m) => [...m.parameters])
    .some(
      (p) =>
        project.hasBehaviour(p.type) &&
        // Options can hold a function without being a service.
        !/(Options|Config|Settings|Props)\b/.test(p.type?.getText() ?? ""),
    );
  return !isGivenService && !members.some((m) => reachesOut(m, project));
}

/** Uses something imported, apart from a library for reactive values, or something of the browser or the process. */
function reachesOut(node: ts.Node, project: Project): boolean {
  if (ts.isTypeNode(node)) return false;
  if (ts.isIdentifier(node)) {
    const from = project.packageOf(node);
    return (
      BROWSER_OR_PROCESS.test(node.text) ||
      (from !== undefined && !/^(rxjs|mobx)(\/|$)/.test(from))
    );
  }
  return ts.forEachChild(node, (child) => reachesOut(child, project)) ?? false;
}

export const noNewService = defineRule({
  id: "dip/no-new-service",
  description: "A class is given its services, it does not create them",
  severity: "warn",
  options: { allowIn: "(Factory|Container|Module|RootStore)$" },
  create({ options, project, report }) {
    /** The file it comes from isn't part of the check, so its name and folder have to tell. */
    const checkUnresolved = (node: ts.NewExpression) => {
      const owner = ts.findAncestor(node, ts.isClassDeclaration);
      const name = node.expression.getText();
      const from = ts.isIdentifier(node.expression)
        ? project.packageOf(node.expression)
        : undefined;
      if (!owner || !from || !/^(\.|@\/|~\/)/.test(from) || isHandedOut(node))
        return;
      if (
        new RegExp(options.allowIn).test(owner.name?.text ?? "") ||
        isTechnology(owner.name?.text ?? "")
      )
        return;
      if (
        isTechnology(name) ||
        COLLABORATOR.test(name) ||
        isInfrastructure(from)
      )
        report(
          node,
          name,
          `${name} is a service. Pass it in instead of creating it with new`,
        );
    };
    return {
      node(node) {
        if (!ts.isNewExpression(node)) return;
        if (isChoice(node) || isNestSetup(node)) return;
        if (isRegistered(node) || isDefault(node, project)) return;
        if (isFactoryMethod(node) || isError(node)) return;
        if (isMounted(node) || isQueued(node) || isNamedLogger(node)) return;
        if (isPluggedIn(node, project)) return;
        if (needsItsOwner(node, project)) return;
        const declaration = project.classOf(node.expression);
        if (!declaration) {
          checkUnresolved(node);
          return;
        }
        const target = new ClassModel(declaration, project);
        if (target.isEntity || onlyKeepsState(target, project)) return;
        const owner = ts.findAncestor(node, ts.isClassDeclaration);
        // A singleton, or `static open() { return new X() }`.
        if (owner === declaration) return;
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
              isTechnology(target.name) ||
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
    };
  },
});

/** `./src/a`, `src/a` and `src/a/` are the same folder. */
const asPrefix = (folder: string) => path.posix.normalize(`${folder}/`);

const inside = (file: string, folder: string) =>
  file.startsWith(asPrefix(folder));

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
  example: { forbid: [{ from: "src/shared", to: "src/features" }] },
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
  example: { folders: ["src/features"] },
  create: ({ options, project, report }) => ({
    file: eachImport(project, (node, from, to, specifier) => {
      for (const parent of options.folders) {
        if (!inside(from, parent) || !inside(to, parent)) continue;
        const child = (f: string) =>
          f.slice(asPrefix(parent).length).split("/")[0];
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

/** Files whose job is to connect the parts, or to talk to the outside world themselves. */
const isWiring = (file: string) =>
  isInfrastructure(file) ||
  /(^|\/)(main|index|app|server|container|composition[\w-]*|bootstrap|config)\.[jt]sx?$|(module|factory|router|routes|repository|gateway|adapter|client|provider)\.[jt]sx?$/i.test(
    file,
  );

export const noConcreteDependency = defineRule({
  id: "dip/no-concrete-dependency",
  description:
    "Code asks for a role (Mailer), not for one technology behind it (SmtpMailer)",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      if (isWiring(project.relative(file.fileName))) return;
      walk(file, (n) => {
        if (
          !ts.isParameter(n) ||
          !n.type ||
          !ts.isTypeReferenceNode(n.type) ||
          !ts.isIdentifier(n.type.typeName)
        )
          return;
        const name = n.type.typeName.text;
        const owner =
          ts.findAncestor(n, ts.isClassDeclaration)?.name?.text ?? "";
        const from = project.packageOf(n.type.typeName);
        if (
          !from ||
          !/^(\.|@\/|~\/)/.test(from) ||
          !isTechnology(name) ||
          isTechnology(owner)
        )
          return;
        const [declaration] = project.declarationsOf(n.type);
        if (
          declaration &&
          !ts.isClassDeclaration(declaration) &&
          !ts.isImportSpecifier(declaration)
        )
          return;
        report(
          n,
          name,
          `This asks for ${name}, so it only works with that one technology. Ask for an interface that ${name} implements`,
        );
      });
    },
  }),
});

export const noInfrastructureImport = defineRule({
  id: "dip/no-infrastructure-import",
  description:
    "Business code is given its outside systems, it does not import a ready-made one",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      const name = project.relative(file.fileName);
      if (
        isWiring(name) ||
        /\.[jt]sx$/.test(name) ||
        /(^|\/)use[A-Z]/.test(name)
      )
        return;
      const reported = new Set<string>();
      for (const f of namedFunctions(file)) {
        walk(f.body, (n) => {
          if (
            !ts.isCallExpression(n) ||
            !ts.isPropertyAccessExpression(n.expression) ||
            !ts.isIdentifier(n.expression.expression)
          )
            return;
          const target = n.expression.expression;
          const from = project.packageOf(target);
          if (
            !from ||
            !/^(\.|@\/|~\/)/.test(from) ||
            !isInfrastructure(from) ||
            reported.has(target.text)
          )
            return;
          reported.add(target.text);
          report(
            n,
            target.text,
            `${f.name} uses ${target.text} from ${from} directly, so it can't run without it. Pass it in as a parameter`,
          );
        });
      }
    },
  }),
});

export const noVendorContract = defineRule({
  id: "dip/no-vendor-contract",
  description: "The project's own contracts do not mention a vendor's types",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    node(node) {
      const isAbstract =
        ts.isClassDeclaration(node) &&
        node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword);
      if (!ts.isInterfaceDeclaration(node) && !isAbstract) return;
      const { name, members } = node;
      const vendor = new Set<string>();
      for (const m of members) {
        if (
          ts.isClassElement(m)
            ? !(ts.isMethodDeclaration(m) && !m.body)
            : !isMethodMember(m)
        )
          continue;
        walk(m, (n) => {
          if (
            ts.isTypeReferenceNode(n) &&
            ts.isIdentifier(n.typeName) &&
            isVendor(project.packageOf(n.typeName) ?? "")
          )
            vendor.add(n.typeName.text);
        });
      }
      if (vendor.size)
        report(
          name ?? node,
          name?.text ?? "",
          `${name?.text} uses ${[...vendor].join(" and ")} from a vendor's package, so everyone who uses it depends on that vendor. Describe the data in your own types`,
        );
    },
  }),
});
