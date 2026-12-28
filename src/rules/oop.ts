import ts from 'typescript';
import { hasModifier, walk } from '../ast.ts';
import { DATABASES } from '../packages.ts';
import type { ClassModel } from '../class-model.ts';
import type { Project } from '../project.ts';
import { defineRule } from '../types.ts';

const WRITABLE = /^(new\s+(Behavior|Replay|Async)?Subject\b|signal\s*[<(])/;

export const noExposedState = defineRule({
  id: 'encapsulation/no-exposed-state',
  description: "Other classes can't change a service's state directly",
  severity: 'warn',
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (!c.isService) return; // component fields have to be public for the template
      for (const m of c.node.members) {
        if (!ts.isPropertyDeclaration(m) || ts.isPrivateIdentifier(m.name) || m.name.getText().startsWith('_')) continue;
        if (m.initializer && (ts.isArrowFunction(m.initializer) || ts.isFunctionExpression(m.initializer))) continue;
        if (hasModifier(m, ts.SyntaxKind.PrivateKeyword) || hasModifier(m, ts.SyntaxKind.ProtectedKeyword)) continue;
        const name = `${c.name}.${m.name.getText()}`;
        if (m.initializer && WRITABLE.test(m.initializer.getText())) report(m.name, name, `Anyone can push values into ${name}. Keep it private and expose a read-only version`);
        else if (!hasModifier(m, ts.SyntaxKind.ReadonlyKeyword)) report(m.name, name, `Anyone can overwrite ${name}. Make it private or readonly`);
      }
    },
  }),
});

export const noHttpInComponent = defineRule({
  id: 'abstraction/no-http-in-component',
  description: 'UI components do not send HTTP requests themselves (async Server Components may)',
  severity: 'error',
  options: { clients: ['fetch', 'axios', 'ky'] },
  create: ({ options, project, report }) => ({
    class(c) {
      if (c.isView && c.dependencies.includes('HttpClient')) report(c.node.name ?? c.node, c.name, `${c.name} uses HttpClient directly. Move the request into a service`);
    },
    function(f) {
      if (!f.isComponent || f.isAsync) return;
      walk(f.node, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.expression : n.expression;
        if (!ts.isIdentifier(callee) || !options.clients.includes(callee.text)) return;
        if (project.declarationsOf(callee).some((d) => project.isOwn(d))) return; // the project's own wrapper
        report(n, f.name, `${f.name} calls ${callee.text} directly. Move the request into a hook or an API module`);
      });
    },
  }),
});

export const noDbInRoute = defineRule({
  id: 'abstraction/no-db-in-route',
  description: 'HTTP routes (Next.js, Express, Fastify, Koa, NestJS) go through a service, not the database',
  severity: 'error',
  options: {},
  create({ project, report }) {
    const usesDatabase = (file: ts.SourceFile) => project.importsOf(file).some((i) => DATABASES.test(i.specifier));

    /** A connection such as `export const db = new Pool()`, but not a repository built around one. */
    const isConnection = (d: ts.Declaration) => {
      if (!ts.isVariableDeclaration(d) || !d.initializer || !project.isOwn(d) || !usesDatabase(d.getSourceFile())) return false;
      if (ts.isObjectLiteralExpression(d.initializer) || ts.isFunctionLike(d.initializer)) return false;
      let fromPackage = false;
      for (const part of [d.type, d.initializer]) {
        if (part) walk(part, (n) => {
          if (ts.isIdentifier(n) && DATABASES.test(project.packageOf(n) ?? '')) fromPackage = true;
        });
      }
      return fromPackage;
    };

    return {
      file(file) {
        if (!isRoute(file, project)) return;
        for (const { node, specifier } of project.importsOf(file)) {
          if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) continue;
          const names: ts.Identifier[] = [];
          if (ts.isImportDeclaration(node)) {
            walk(node, (n) => {
              if (ts.isImportSpecifier(n) || ts.isImportClause(n)) if (n.name) names.push(n.name);
            });
          }
          if (DATABASES.test(specifier) || names.some((n) => project.declarationsOf(n).some(isConnection))) {
            report(node, specifier, `This route uses the database directly (${specifier}). Move the query into a service or repository`);
          }
        }
      },
    };
  },
});

function isRoute(file: ts.SourceFile, project: Project) {
  const name = project.relative(file.fileName);
  if (/(^|\/)app\/(.*\/)?route\.[jt]sx?$/.test(name) || /(^|\/)pages\/api\//.test(name)) return true;
  let found = false;
  walk(file, (n) => {
    if (ts.isDecorator(n) && ts.isCallExpression(n.expression) && n.expression.expression.getText() === 'Controller') found = true;
    // app.get('/users', …): a path, then at least one handler
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.arguments.length < 2) return;
    const isPath = ts.isStringLiteralLike(n.arguments[0]) && n.arguments[0].text.startsWith('/');
    const isVerb = /^(get|post|put|patch|delete)$/.test(n.expression.name.text);
    const isServer = /^(app|router|server|fastify|\w+Router)$/.test(n.expression.expression.getText());
    if (isPath && isVerb && isServer) found = true;
  });
  return found;
}

export const maxDepth = defineRule({
  id: 'inheritance/max-depth',
  description: 'Inheritance chains stay short (library classes are not counted)',
  severity: 'warn',
  options: { max: 2 },
  create: ({ options, report }) => ({
    class(c) {
      const chain = c.ancestors.map((a) => a.name);
      if (chain.length > options.max) report(c.node.name ?? c.node, c.name, `${c.name} has ${chain.length} levels above it (max ${options.max}): ${chain.join(' > ')}. Hold a helper object instead of adding a level`);
    },
  }),
});

export const noInstanceofChain = defineRule({
  id: 'polymorphism/no-instanceof-chain',
  description: 'Behaviour is chosen by overriding, not by testing classes one by one',
  severity: 'warn',
  options: { max: 2 },
  create: ({ options, report }) => ({
    node(node) {
      if (!ts.isBlock(node) && !ts.isSourceFile(node)) return;
      const tests = new Map<string, string[]>(); // tested value -> classes, for `else if` as well as one `if` after another
      let first: ts.Statement | undefined;
      for (const statement of node.statements) {
        for (let n: ts.Statement | undefined = statement; n && ts.isIfStatement(n); n = n.elseStatement) {
          const e = n.expression;
          if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword) continue;
          if (/(Error|Exception)$/.test(e.right.getText())) continue; // sorting errors by class is how catch works
          first ??= statement;
          tests.set(e.left.getText(), [...(tests.get(e.left.getText()) ?? []), e.right.getText()]);
        }
      }
      for (const classes of tests.values()) {
        if (classes.length > options.max) report(first ?? node, classes.join(), `Tests ${classes.length} classes in a row (${classes.join(', ')}). Give them a shared method instead`);
      }
    },
  }),
});

const BUILT_IN = new Set(['Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'Promise']);

export const noBuiltInExtends = defineRule({
  id: 'inheritance/no-built-in-extends',
  description: 'A class holds a collection instead of extending Array, Map or Set',
  severity: 'warn',
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      const parent = c.node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0].expression;
      if (!parent || !BUILT_IN.has(parent.getText()) || project.classOf(parent)) return;
      report(c.node.name ?? c.node, c.name, `${c.name} extends ${parent.getText()}, so callers get all its methods too. Keep the ${parent.getText()} in a private field`);
    },
  }),
});

const isPublic = (m: ts.PropertyDeclaration) =>
  !ts.isPrivateIdentifier(m.name) && !m.name.getText().startsWith('_') &&
  ![ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.ReadonlyKeyword].some((k) => hasModifier(m, k));

export const noBypassedCheck = defineRule({
  id: 'encapsulation/no-bypassed-check',
  description: 'A field that a method checks before writing is not also writable from outside',
  severity: 'warn',
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return;
      const reported = new Set<string>();
      for (const m of c.methods) {
        let throws = false;
        const written: ts.MemberName[] = [];
        walk(m.body, (n) => {
          if (ts.isThrowStatement(n)) throws = true;
          const isAssignment = ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
          if (isAssignment && ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword) written.push(n.left.name);
        });
        if (!throws) continue;
        for (const name of written) {
          const field = c.node.members.filter(ts.isPropertyDeclaration).find((f) => f.name.getText() === name.text);
          const isOpen = field ? isPublic(field) : isPlainJsField(c, name);
          if (!isOpen || reported.has(name.text)) continue;
          reported.add(name.text);
          report(field?.name ?? name, `${c.name}.${name.text}`, `${c.name}.${m.name} checks before it changes ${name.text}, but anyone can set ${name.text} directly. Make it private with a getter`);
        }
      }
    },
  }),
});

/** In JavaScript a field can exist only through `this.x = …`. */
function isPlainJsField(c: ClassModel, name: ts.MemberName) {
  const inJs = /\.[cm]?jsx?$/.test(c.node.getSourceFile().fileName);
  return inJs && !ts.isPrivateIdentifier(name) && !name.text.startsWith('_') && !c.methods.some((m) => m.name === name.text);
}

export const noLeakedCollection = defineRule({
  id: 'encapsulation/no-leaked-collection',
  description: 'A private array, Map or Set is not handed out for others to change',
  severity: 'warn',
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return; // the template reads through these getters
      const hasSetter = (name: string) => c.node.members.some((m) => ts.isSetAccessor(m) && m.name.getText() === name);
      const isCollection = (f: ts.PropertyDeclaration) =>
        (f.initializer && (ts.isArrayLiteralExpression(f.initializer) || (ts.isNewExpression(f.initializer) && /^(Array|Map|Set)$/.test(f.initializer.expression.getText())))) ||
        (f.type && (ts.isArrayTypeNode(f.type) || /^(Array|Map|Set)</.test(f.type.getText())));
      const isHidden = (f: ts.PropertyDeclaration) => ts.isPrivateIdentifier(f.name) || hasModifier(f, ts.SyntaxKind.PrivateKeyword);
      const hidden = new Set(c.node.members.filter(ts.isPropertyDeclaration).filter((f) => isHidden(f) && isCollection(f)).map((f) => f.name.getText()));
      for (const m of c.methods) {
        if (!hidden.size || !ts.isBlock(m.body) || ts.isPrivateIdentifier(m.node.name) || hasModifier(m.node, ts.SyntaxKind.PrivateKeyword)) continue;
        const returnType = ts.isMethodDeclaration(m.node) || ts.isAccessor(m.node) ? m.node.type : undefined;
        if (hasSetter(m.name)) continue; // it can be replaced from outside anyway
        if (/^(readonly\s|Readonly)/.test(returnType?.getText() ?? '')) continue;
        const last = m.body.statements.at(-1);
        const value = last && ts.isReturnStatement(last) && last.expression;
        if (!value || !ts.isPropertyAccessExpression(value) || value.expression.kind !== ts.SyntaxKind.ThisKeyword || !hidden.has(value.name.text)) continue;
        report(m.node.name, `${c.name}.${m.name}`, `${c.name}.${m.name} returns the private ${value.name.text} itself, so callers can change it. Return a copy or a readonly type`);
      }
    },
  }),
});
