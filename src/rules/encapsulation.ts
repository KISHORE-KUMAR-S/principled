import ts from 'typescript';
import { hasModifier, isOnThis, walk, writesIn } from '../ast.ts';
import { ClassModel } from '../class-model.ts';
import { defineRule } from '../types.ts';

const WRITABLE = /^(new\s+(Behavior|Replay|Async)?Subject\b|signal\s*[<(])/;

export const noExposedState = defineRule({
  id: "encapsulation/no-exposed-state",
  description: "Other classes can't change a service's state directly",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (!c.isService) return; // component fields have to be public for the template
      for (const m of c.node.members) {
        if (
          !ts.isPropertyDeclaration(m) ||
          ts.isPrivateIdentifier(m.name) ||
          m.name.getText().startsWith("_")
        )
          continue;
        if (
          m.initializer &&
          (ts.isArrowFunction(m.initializer) ||
            ts.isFunctionExpression(m.initializer))
        )
          continue;
        if (
          hasModifier(m, ts.SyntaxKind.PrivateKeyword) ||
          hasModifier(m, ts.SyntaxKind.ProtectedKeyword)
        )
          continue;
        const name = `${c.name}.${m.name.getText()}`;
        if (m.initializer && WRITABLE.test(m.initializer.getText()))
          report(
            m.name,
            name,
            `Anyone can push values into ${name}. Keep it private and expose a read-only version`,
          );
        else if (!hasModifier(m, ts.SyntaxKind.ReadonlyKeyword))
          report(
            m.name,
            name,
            `Anyone can overwrite ${name}. Make it private or readonly`,
          );
      }
    },
  }),
});

export const noBypassedCheck = defineRule({
  id: "encapsulation/no-bypassed-check",
  description:
    "A field that a method checks before writing is not also writable from outside",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return;
      const reported = new Set<string>();
      for (const m of c.methods) {
        let throws = false;
        walk(m.body, (n) => {
          if (ts.isThrowStatement(n)) throws = true;
        });
        if (!throws) continue;
        for (const { target, kind } of writesIn(m.body)) {
          const name = target.name.text;
          const field = c.openField(name);
          const isOpen = field
            ? kind === "collection" ||
              !hasModifier(field, ts.SyntaxKind.ReadonlyKeyword)
            : isPlainJsField(c, target.name);
          if (!isOnThis(target) || !isOpen || reported.has(name)) continue;
          reported.add(name);
          report(
            field?.name ?? target.name,
            `${c.name}.${name}`,
            `${c.name}.${m.name} checks before it changes ${name}, but anyone can change ${name} directly. Make it private with a getter`,
          );
        }
      }
    },
  }),
});

/** In JavaScript a field can exist only through `this.x = …`. */
function isPlainJsField(c: ClassModel, name: ts.MemberName) {
  const inJs = /\.[cm]?jsx?$/.test(c.node.getSourceFile().fileName);
  return (
    inJs &&
    !ts.isPrivateIdentifier(name) &&
    !name.text.startsWith("_") &&
    !c.declares(name.text)
  );
}

export const noOutsideWrite = defineRule({
  id: "encapsulation/no-outside-write",
  description: "Code outside a class does not change that class's fields",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      for (const { target } of writesIn(file)) {
        if (
          isOnThis(target) ||
          target.expression.kind === ts.SyntaxKind.SuperKeyword
        )
          continue;
        const owner = project
          .typeOf(target.expression)
          .getSymbol()
          ?.declarations?.find(ts.isClassDeclaration);
        if (
          !owner ||
          !project.isOwn(owner) ||
          ts.findAncestor(target, ts.isClassDeclaration) === owner
        )
          continue;
        const c = new ClassModel(owner, project);
        // Data classes have no rules to protect, and frameworks set the inputs of components.
        const hasBehaviour = c.methods.some((m) =>
          ts.isMethodDeclaration(m.node),
        );
        const isField = c.openField(target.name.text) !== undefined;
        if (c.isView || !hasBehaviour || !isField) continue;
        report(
          target,
          `${c.name}.${target.name.text}`,
          `This changes ${c.name}.${target.name.text} from outside. Give ${c.name} a method that does it`,
        );
      }
    },
  }),
});

export const noLeakedCollection = defineRule({
  id: "encapsulation/no-leaked-collection",
  description:
    "A private array, Map or Set is not handed out for others to change",
  severity: "warn",
  options: {},
  create: ({ report }) => ({
    class(c) {
      if (c.isView) return; // the template reads through these getters
      const hasSetter = (name: string) =>
        c.node.members.some(
          (m) => ts.isSetAccessor(m) && m.name.getText() === name,
        );
      const isCollection = (f: ts.PropertyDeclaration) =>
        (f.initializer &&
          (ts.isArrayLiteralExpression(f.initializer) ||
            (ts.isNewExpression(f.initializer) &&
              /^(Array|Map|Set)$/.test(f.initializer.expression.getText())))) ||
        (f.type &&
          (ts.isArrayTypeNode(f.type) ||
            /^(Array|Map|Set)</.test(f.type.getText())));
      const isHidden = (f: ts.PropertyDeclaration) =>
        ts.isPrivateIdentifier(f.name) ||
        hasModifier(f, ts.SyntaxKind.PrivateKeyword);
      const hidden = new Set(
        c.node.members
          .filter(ts.isPropertyDeclaration)
          .filter((f) => isHidden(f) && isCollection(f))
          .map((f) => f.name.getText()),
      );
      for (const m of c.methods) {
        if (
          !hidden.size ||
          !ts.isBlock(m.body) ||
          ts.isPrivateIdentifier(m.node.name) ||
          hasModifier(m.node, ts.SyntaxKind.PrivateKeyword)
        )
          continue;
        const returnType =
          ts.isMethodDeclaration(m.node) || ts.isAccessor(m.node)
            ? m.node.type
            : undefined;
        if (hasSetter(m.name)) continue; // it can be replaced from outside anyway
        if (/^(readonly\s|Readonly)/.test(returnType?.getText() ?? ""))
          continue;
        const last = m.body.statements.at(-1);
        const value = last && ts.isReturnStatement(last) && last.expression;
        if (
          !value ||
          !ts.isPropertyAccessExpression(value) ||
          value.expression.kind !== ts.SyntaxKind.ThisKeyword ||
          !hidden.has(value.name.text)
        )
          continue;
        report(
          m.node.name,
          `${c.name}.${m.name}`,
          `${c.name}.${m.name} returns the private ${value.name.text} itself, so callers can change it. Return a copy or a readonly type`,
        );
      }
    },
  }),
});
