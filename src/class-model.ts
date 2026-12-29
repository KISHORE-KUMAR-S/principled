import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { Project } from "./project.ts";
import { hasModifier, walk } from "./ast.ts";

// TypeORM, MikroORM, Mongoose and Sequelize.
const ENTITY_DECORATORS = [
  "Entity",
  "ChildEntity",
  "ViewEntity",
  "Embeddable",
  "Schema",
  "Table",
];

const SERVICE_NAME = /(Service|Repository|Store|Controller|Manager|Gateway)$/;

export interface Method {
  name: string;
  node: ts.ClassElement & { name: ts.PropertyName };
  body: ts.ConciseBody;
}

/** One class, with the framework facts the rules need. */
export class ClassModel {
  readonly node: ts.ClassDeclaration;
  readonly name: string;
  readonly decorators: Map<string, ts.CallExpression>;
  readonly #project: Project;
  #templateWords?: Set<string>;

  constructor(node: ts.ClassDeclaration, project: Project) {
    this.node = node;
    this.name = node.name?.text ?? "(anonymous class)";
    this.#project = project;
    this.decorators = new Map(
      (ts.getDecorators(node) ?? [])
        .map((d) => d.expression)
        .filter(ts.isCallExpression)
        .map((call): [string, ts.CallExpression] => [
          call.expression.getText(),
          call,
        ]),
    );
  }

  get isInjectable() {
    return this.decorators.has("Injectable");
  }

  get isView() {
    return this.decorators.has("Component") || this.decorators.has("Directive");
  }

  /** Angular or NestJS creates it, so everything in its constructor is a dependency. */
  get isManaged() {
    return (
      this.isInjectable ||
      this.isView ||
      ["Pipe", "Controller", "Resolver"].some((d) => this.decorators.has(d))
    );
  }

  /** Marked as a service, or named like one (plain Node.js has no decorator to go by). */
  get isService() {
    return this.isInjectable || (!this.isView && SERVICE_NAME.test(this.name));
  }

  /** A database record: code creates it with `new`, and the database library reads its members. */
  get isEntity() {
    return ENTITY_DECORATORS.some((d) => this.decorators.has(d));
  }

  /** A library finds these members through inheritance, so a private field can't replace the base class. */
  get hasDecoratedMembers() {
    return this.node.members.some(
      (m) => ts.canHaveDecorators(m) && ts.getDecorators(m)?.length,
    );
  }

  /** A column or relation: the database library and the code around it fill these in. */
  isMapped(field: ts.Node | undefined) {
    return (
      this.isEntity &&
      field !== undefined &&
      ts.canHaveDecorators(field) &&
      !!ts.getDecorators(field)?.length
    );
  }

  /** What the parent template sets: `@Input() x` and `x = input()`. */
  get inputs(): ts.PropertyDeclaration[] {
    return this.node.members
      .filter(ts.isPropertyDeclaration)
      .filter(
        (m) =>
          (ts.getDecorators(m) ?? []).some((d) =>
            /^@Input\b/.test(d.getText()),
          ) || /^input\s*[.<(]/.test(m.initializer?.getText() ?? ""),
      );
  }

  /** Methods, accessors and arrow-function fields, as { name, node, body }. */
  get methods(): Method[] {
    return this.node.members.flatMap((member) => {
      if (hasModifier(member, ts.SyntaxKind.StaticKeyword) || !member.name)
        return [];
      const fn = ts.isPropertyDeclaration(member) ? member.initializer : member;
      const callable =
        fn &&
        (ts.isMethodDeclaration(fn) ||
          ts.isAccessor(fn) ||
          ts.isArrowFunction(fn) ||
          ts.isFunctionExpression(fn));
      return callable && fn.body
        ? [
            {
              name: member.name.getText(),
              node: member as Method["node"],
              body: fn.body,
            },
          ]
        : [];
    });
  }

  method(name: string) {
    return this.methods.find((m) => m.name === name);
  }

  /** Declares it in any way, including `abstract` and without a body. */
  declares(name: string) {
    return this.node.members.some((m) => m.name?.getText() === name);
  }

  /** The declaration of a field that other code can write to, including `constructor(public x)`. */
  openField(
    name: string,
  ): ts.PropertyDeclaration | ts.ParameterDeclaration | undefined {
    const closed = [
      ts.SyntaxKind.PrivateKeyword,
      ts.SyntaxKind.ProtectedKeyword,
    ];
    const isOpen = (f: ts.Node) =>
      !name.startsWith("_") &&
      !name.startsWith("#") &&
      !closed.some((k) => hasModifier(f, k));
    const field = this.node.members
      .filter(ts.isPropertyDeclaration)
      .find((f) => f.name.getText() === name);
    if (field) return isOpen(field) ? field : undefined;
    const parameters = this.node.members
      .filter(ts.isConstructorDeclaration)
      .flatMap((m) => [...m.parameters]);
    return parameters.find(
      (p) =>
        p.name.getText() === name &&
        isOpen(p) &&
        [ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ReadonlyKeyword].some((k) =>
          hasModifier(p, k),
        ),
    );
  }

  /** What the class is given: constructor parameters and `inject()` fields. */
  get dependencies(): string[] {
    const params =
      this.node.members.filter(ts.isConstructorDeclaration).find((m) => m.body)
        ?.parameters ?? [];
    const fromConstructor = params
      .filter((p) => this.isManaged || this.#project.hasBehaviour(p.type))
      .map((p) => p.type?.getText() ?? p.name.getText());
    const fromInject = this.node.members
      .filter(ts.isPropertyDeclaration)
      .flatMap((m) => {
        const tokens: string[] = [];
        const visit = (n: ts.Node) => {
          if (ts.isFunctionLike(n)) return;
          if (ts.isCallExpression(n) && n.expression.getText() === "inject")
            tokens.push(n.arguments[0]?.getText() ?? "");
          ts.forEachChild(n, visit);
        };
        if (m.initializer) visit(m.initializer);
        return tokens;
      });
    return [...fromConstructor, ...fromInject];
  }

  /** The class this one extends, when it is part of the linted project. */
  get base(): ClassModel | undefined {
    const clause = this.node.heritageClauses?.find(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
    );
    const node = clause && this.#project.classOf(clause.types[0].expression);
    return node && this.#project.isOwn(node)
      ? new ClassModel(node, this.#project)
      : undefined;
  }

  get ancestors(): ClassModel[] {
    const found: ClassModel[] = [];
    let next = this.base;
    while (next) {
      const { node } = next;
      if (found.some((a) => a.node === node)) break;
      found.push(next);
      next = next.base;
    }
    return found;
  }

  /** Every identifier in the component's template (inline or templateUrl). */
  get templateWords(): Set<string> {
    return (this.#templateWords ??= new Set(
      this.templateText.match(/[A-Za-z_$][\w$]*/g),
    ));
  }

  /** The component's template (inline or templateUrl). */
  get templateText(): string {
    const meta = this.decorators.get("Component")?.arguments[0];
    if (!meta || !ts.isObjectLiteralExpression(meta)) return "";
    const value = (key: string) =>
      meta.properties
        .filter(ts.isPropertyAssignment)
        .find((p) => p.name.getText() === key)?.initializer;
    const inline = value("template");
    if (inline) return inline.getText();
    const url = value("templateUrl");
    if (!url || !ts.isStringLiteralLike(url)) return "";
    const file = path.resolve(
      path.dirname(this.node.getSourceFile().fileName),
      url.text,
    );
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  }

  /** Names read or written through `this` inside a node, or null if `this` itself escapes. */
  static membersUsed(node: ts.Node): Set<string> | null {
    const names = new Set<string>();
    let escapes = false;
    walk(node, (n) => {
      if (n.kind !== ts.SyntaxKind.ThisKeyword) return;
      if (ts.isPropertyAccessExpression(n.parent))
        names.add(n.parent.name.text);
      else escapes = true;
    });
    return escapes ? null : names;
  }
}
