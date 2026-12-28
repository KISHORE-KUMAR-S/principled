import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { hasModifier, walk } from './ast.js';

const SERVICE_NAME = /(Service|Repository|Store|Controller|Manager|Gateway)$/;

/** One class, with the framework facts the rules need. */
export class ClassModel {
  #project;
  #templateWords;

  constructor(node, project) {
    this.node = node;
    this.name = node.name?.text ?? '(anonymous class)';
    this.#project = project;
    this.decorators = new Map(
      (ts.getDecorators(node) ?? [])
        .map((d) => d.expression)
        .filter(ts.isCallExpression)
        .map((call) => [call.expression.getText(), call]),
    );
  }

  get isInjectable() {
    return this.decorators.has('Injectable');
  }

  get isView() {
    return this.decorators.has('Component') || this.decorators.has('Directive');
  }

  /** Angular or NestJS creates it, so everything in its constructor is a dependency. */
  get isManaged() {
    return this.isInjectable || this.isView || ['Pipe', 'Controller', 'Resolver'].some((d) => this.decorators.has(d));
  }

  /** Marked as a service, or named like one (plain Node.js has no decorator to go by). */
  get isService() {
    return this.isInjectable || (!this.isView && SERVICE_NAME.test(this.name));
  }

  /** Methods, accessors and arrow-function fields, as { name, node, body }. */
  get methods() {
    return this.node.members.flatMap((member) => {
      if (hasModifier(member, ts.SyntaxKind.StaticKeyword) || !member.name) return [];
      const fn = ts.isPropertyDeclaration(member) ? member.initializer : member;
      const callable = fn && (ts.isMethodDeclaration(fn) || ts.isAccessor(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn));
      return callable && fn.body ? [{ name: member.name.getText(), node: member, body: fn.body }] : [];
    });
  }

  method(name) {
    return this.methods.find((m) => m.name === name);
  }

  /** What the class is given: constructor parameters and `inject()` fields. */
  get dependencies() {
    const params = this.node.members.find((m) => ts.isConstructorDeclaration(m) && m.body)?.parameters ?? [];
    const fromConstructor = params
      .filter((p) => this.isManaged || this.#project.hasBehaviour(p.type))
      .map((p) => p.type?.getText() ?? p.name.getText());
    const fromInject = this.node.members
      .filter((m) => ts.isPropertyDeclaration(m) && m.initializer)
      .flatMap((m) => {
        const tokens = [];
        const visit = (n) => {
          if (ts.isFunctionLike(n)) return;
          if (ts.isCallExpression(n) && n.expression.getText() === 'inject') tokens.push(n.arguments[0]?.getText());
          ts.forEachChild(n, visit);
        };
        visit(m.initializer);
        return tokens;
      });
    return [...fromConstructor, ...fromInject];
  }

  /** The class this one extends, when it is part of the linted project. */
  get base() {
    const clause = this.node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
    const node = clause && this.#project.classOf(clause.types[0].expression);
    return node && this.#project.isOwn(node) ? new ClassModel(node, this.#project) : undefined;
  }

  get ancestors() {
    const found = [];
    for (let c = this.base; c && !found.some((a) => a.node === c.node); c = c.base) found.push(c);
    return found;
  }

  /** Every identifier in the component's template (inline or templateUrl). */
  get templateWords() {
    return (this.#templateWords ??= new Set(this.#templateText().match(/[A-Za-z_$][\w$]*/g)));
  }

  #templateText() {
    const meta = this.decorators.get('Component')?.arguments[0];
    if (!meta || !ts.isObjectLiteralExpression(meta)) return '';
    const value = (key) => meta.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === key)?.initializer;
    const inline = value('template');
    if (inline) return inline.getText();
    const url = value('templateUrl');
    if (!url || !ts.isStringLiteralLike(url)) return '';
    const file = path.resolve(path.dirname(this.node.getSourceFile().fileName), url.text);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }

  /** Names read or written through `this` inside a node, or null if `this` itself escapes. */
  static membersUsed(node) {
    const names = new Set();
    let escapes = false;
    walk(node, (n) => {
      if (n.kind !== ts.SyntaxKind.ThisKeyword) return;
      if (ts.isPropertyAccessExpression(n.parent)) names.add(n.parent.name.text);
      else escapes = true;
    });
    return escapes ? null : names;
  }
}
