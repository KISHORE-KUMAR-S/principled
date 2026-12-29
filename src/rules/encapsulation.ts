import ts from "typescript";
import {
  type Write,
  equality,
  hasModifier,
  isOnThis,
  throwsIn,
  walk,
  writesIn,
} from "../ast.ts";
import { ClassModel } from "../class-model.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

const WRITABLE = /^(new\s+(Behavior|Replay|Async)?Subject\b|signal\s*[<(])/;

/** `!this.pool` and `user === undefined`: asks whether something is there, which says nothing about what is allowed. */
function isPresenceTest(test: ts.Expression, project: Project): boolean {
  if (ts.isParenthesizedExpression(test))
    return isPresenceTest(test.expression, project);
  if (ts.isBinaryExpression(test)) {
    const { left, right, operatorToken } = test;
    if (
      [
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
      ].includes(operatorToken.kind)
    )
      return isPresenceTest(left, project) && isPresenceTest(right, project);
    return (
      equality(test) !== undefined && /^(null|undefined)$/.test(right.getText())
    );
  }
  if (
    !ts.isPrefixUnaryExpression(test) ||
    test.operator !== ts.SyntaxKind.ExclamationToken
  )
    return false;
  const { operand } = test;
  // An empty text, a 0 or a `false` is a value that isn't allowed.
  const isValue =
    project.typeOf(operand).getNonNullableType().flags &
    (ts.TypeFlags.BooleanLike |
      ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike);
  return (
    !isValue &&
    (ts.isIdentifier(operand) || ts.isPropertyAccessExpression(operand))
  );
}

/** `cache.clear()` on a service only looks like a change to a list. */
const isCollection = (node: ts.Node, project: Project) =>
  /^(Array|Map|Set|WeakMap|WeakSet)$/.test(
    project.typeOf(node).getNonNullableType().getSymbol()?.name ?? "",
  );

/** The `this` in `this.isOpen` and `this.items.length`, but not in `this.config.secret`: that belongs to something else. */
function isOwnState(node: ts.Node): boolean {
  if (node.kind !== ts.SyntaxKind.ThisKeyword) return false;
  const { parent: deeper } = node.parent;
  return (
    !ts.isPropertyAccessExpression(deeper) ||
    ts.isCallExpression(deeper.parent) ||
    /^(length|size)$/.test(deeper.name.text)
  );
}

/**
 * The names in the conditions that lead to a `throw`, with `this` for the object's own state.
 * `this.config.secret` gives `secret` and `this.config`: storing another setting isn't what it guards.
 */
function guardNames(
  check: ts.ThrowStatement,
  method: ts.Node,
  project: Project,
): Set<string> {
  const names = new Set<string>();
  for (let n: ts.Node = check; n !== method; n = n.parent)
    if (
      ts.isIfStatement(n.parent) &&
      n !== n.parent.expression &&
      !isPresenceTest(n.parent.expression, project)
    )
      walk(n.parent.expression, (inner) => {
        if (isOwnState(inner)) names.add("this");
        if (!ts.isIdentifier(inner)) return;
        const { parent } = inner;
        const isOwner =
          ts.isPropertyAccessExpression(parent) &&
          parent.expression.kind === ts.SyntaxKind.ThisKeyword &&
          !isOwnState(parent.expression);
        names.add(isOwner ? `this.${inner.text}` : inner.text);
      });
  return names;
}

/** What is stored: `n` in `this.x = n`, `this.x += n` and `this.x.push(n)`. */
function writtenNames({ target }: Write): string[] {
  const { parent } = target;
  const written: readonly ts.Node[] = ts.isBinaryExpression(parent)
    ? [parent.right]
    : ts.isPropertyAccessExpression(parent) &&
        ts.isCallExpression(parent.parent)
      ? parent.parent.arguments
      : [];
  const names: string[] = [];
  for (const node of written)
    walk(node, (n) => {
      if (ts.isIdentifier(n)) names.push(n.text);
    });
  return names;
}

/** A function kept in a field is something the class calls, not state. */
const isFunctionField = (field: ts.Node, project: Project) =>
  project.typeOf(field).getNonNullableType().getCallSignatures().length > 0;

/** `computedFn(() => …)` or `debounce(() => …)`. */
const wrapsFunction = (value: ts.Expression | undefined) =>
  value !== undefined &&
  ts.isCallExpression(value) &&
  value.arguments[0] !== undefined &&
  (ts.isArrowFunction(value.arguments[0]) ||
    ts.isFunctionExpression(value.arguments[0]));

/** Svelte's `$derived` is calculated, never set. */
const DERIVED = /^\$derived\b/;

export const noExposedState = defineRule({
  id: "encapsulation/no-exposed-state",
  description: "Other classes can't change a service's state directly",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      if (!c.isService) return; // component fields have to be public for the template
      const written = new Set(
        writesIn(c.node).map(({ target }) => target.name.text),
      );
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
        if (
          isFunctionField(m, project) ||
          wrapsFunction(m.initializer) ||
          DERIVED.test(m.initializer?.getText() ?? "")
        )
          continue;
        const own = m.name.getText();
        // The class it extends decided that this field is open.
        if (c.ancestors.some((a) => a.openField(own))) continue;
        // Never written, so it is a constant: `static id = "line"`.
        if (hasModifier(m, ts.SyntaxKind.StaticKeyword) && !written.has(own))
          continue;
        const name = `${c.name}.${own}`;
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
  create: ({ project, report }) => ({
    class(c) {
      if (c.isView) return;
      const reported = new Set<string>();
      for (const m of c.methods) {
        const checks = throwsIn(m.body);
        if (!checks.length) continue;
        for (const write of writesIn(m.body)) {
          const { target, kind } = write;
          if (kind === "collection" && !isCollection(target, project)) continue;
          const stored = writtenNames(write);
          const isChecked = checks.some((check) => {
            if (check.getStart() > target.getStart()) return false;
            const names = guardNames(check, m.body, project);
            return (
              names.has(target.name.text) ||
              names.has(`this.${target.name.text}`) ||
              stored.some((n) => names.has(n)) ||
              // `if (!this.#open) throw` guards what is added, not a counter or a flag next to it.
              (names.has("this") && stored.length > 0)
            );
          });
          if (!isChecked) continue;
          if (kind === "collection" && project.isOwnObject(target)) continue;
          const name = target.name.text;
          const field = c.openField(name);
          const isOpen = field
            ? kind === "collection" ||
              !hasModifier(field, ts.SyntaxKind.ReadonlyKeyword)
            : isPlainJsField(c, target.name);
          if (!isOnThis(target) || !isOpen || reported.has(name)) continue;
          if (c.isMapped(field)) continue;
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

/** Lit and Stencil. */
const isElementProperty = (field: ts.Node) =>
  ts.canHaveDecorators(field) &&
  (ts.getDecorators(field) ?? []).some((d) =>
    /^@(property|Prop)\b/.test(d.getText()),
  );

export const noOutsideWrite = defineRule({
  id: "encapsulation/no-outside-write",
  description: "Code outside a class does not change that class's fields",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    file(file) {
      for (const { target, kind } of writesIn(file)) {
        if (
          isOnThis(target) ||
          (kind === "collection" && project.isOwnObject(target)) ||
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
        const field = c.openField(target.name.text);
        if (c.isView || !hasBehaviour || !field || c.isMapped(field)) continue;
        // `socket.onClose = …` hands over a callback, and a web component's properties are its inputs.
        if (kind === "replace" && isFunctionField(field, project)) continue;
        if (isElementProperty(field)) continue;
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

export const noPrivateAccess = defineRule({
  id: "encapsulation/no-private-access",
  description:
    "Code does not reach another object's private members through ['name'] or `as any`",
  severity: "warn",
  options: {},
  create({ project, report }) {
    const isPrivate = (type: ts.Type, name: string) =>
      type
        .getSymbol()
        ?.declarations?.some(
          (d) =>
            ts.isClassDeclaration(d) &&
            project.isOwn(d) &&
            d.members.some(
              (m) =>
                m.name?.getText() === name &&
                (hasModifier(m, ts.SyntaxKind.PrivateKeyword) ||
                  hasModifier(m, ts.SyntaxKind.ProtectedKeyword)),
            ),
        );
    const reported = new Set<string>();
    const add = (node: ts.Node, name: string) => {
      const key = `${node.getSourceFile().fileName}:${name}`;
      if (!reported.has(key))
        report(
          node,
          name,
          `This gets around the private ${name}. Add a public method that does what is needed`,
        );
      reported.add(key);
    };
    return {
      node(node) {
        if (
          ts.isElementAccessExpression(node) &&
          ts.isStringLiteralLike(node.argumentExpression) &&
          node.expression.kind !== ts.SyntaxKind.ThisKeyword
        ) {
          const name = node.argumentExpression.text;
          if (isPrivate(project.typeOf(node.expression), name)) add(node, name);
        }
        // (ledger as any).entries
        if (
          ts.isPropertyAccessExpression(node) &&
          ts.isParenthesizedExpression(node.expression) &&
          ts.isAsExpression(node.expression.expression)
        ) {
          if (
            isPrivate(
              project.typeOf(node.expression.expression.expression),
              node.name.text,
            )
          )
            add(node, node.name.text);
        }
      },
    };
  },
});

const CHANGES_ARRAY = /^(push|pop|shift|unshift|splice|sort|reverse)$/;

export const noChangedInput = defineRule({
  id: "encapsulation/no-changed-input",
  description:
    "A component does not change the objects and arrays its parent gave it",
  severity: "warn",
  options: {},
  create({ report }) {
    /** Calls back for each change to something for which `inputOf` gives a name. */
    const check = (
      root: ts.Node,
      component: string,
      inputOf: (e: ts.Expression) => string | undefined,
    ) => {
      const reported = new Set<string>();
      const add = (at: ts.Node, input: string | undefined) => {
        if (!input || reported.has(input)) return;
        reported.add(input);
        report(
          at,
          `${component}.${input}`,
          `${component} changes ${input}, which belongs to its parent. Tell the parent with an event, or work on a copy`,
        );
      };
      walk(root, (n) => {
        if (
          ts.isCallExpression(n) &&
          ts.isPropertyAccessExpression(n.expression) &&
          CHANGES_ARRAY.test(n.expression.name.text)
        )
          add(n, inputOf(n.expression.expression));
      });
      for (const { target, kind } of writesIn(root))
        if (kind !== "collection") add(target, inputOf(target.expression));
    };
    return {
      class(c) {
        if (!c.isView) return;
        const inputs = new Set(c.inputs.map((i) => i.name.getText()));
        check(c.node, c.name, (e) =>
          ts.isPropertyAccessExpression(e) &&
          isOnThis(e) &&
          inputs.has(e.name.text)
            ? e.name.text
            : undefined,
        );
      },
      function(f) {
        const props = f.node.parameters[0]?.name;
        if (!f.isComponent || !props) return;
        const names = new Set(
          ts.isObjectBindingPattern(props)
            ? props.elements
                .filter((e) => !e.dotDotDotToken)
                .map((e) => e.name.getText())
            : [],
        );
        // A ref is made to be written to.
        const isRef = (name: string) => /ref$/i.test(name);
        check(f.node, f.name, (e) => {
          if (ts.isIdentifier(e) && names.has(e.text) && !isRef(e.text))
            return e.text;
          return ts.isPropertyAccessExpression(e) &&
            ts.isIdentifier(props) &&
            e.expression.getText() === props.text &&
            !isRef(e.name.text)
            ? e.name.text
            : undefined;
        });
      },
    };
  },
});

export const noGlobalElement = defineRule({
  id: "encapsulation/no-global-element",
  description:
    "A component does not look up its own elements by a page-wide id",
  severity: "warn",
  options: {},
  create({ report }) {
    const check = (root: ts.Node, name: string) => {
      let first: ts.Node | undefined;
      walk(root, (n) => {
        if (
          first ||
          !ts.isCallExpression(n) ||
          !/^(window\.)?document\.(getElementById|querySelector)$/.test(
            n.expression.getText(),
          )
        )
          return;
        const [id] = n.arguments;
        if (
          id &&
          ts.isStringLiteralLike(id) &&
          (n.expression.getText().endsWith("ById") ||
            id.text.startsWith("#")) &&
          !/root|portal/i.test(id.text)
        )
          first = n;
      });
      if (first)
        report(
          first,
          name,
          `${name} finds an element by an id that the whole page shares, so two copies of it would clash. Use a template reference or a ref`,
        );
    };
    return {
      class(c) {
        if (c.isView) check(c.node, c.name);
      },
      function(f) {
        if (f.isComponent) check(f.node, f.name);
      },
    };
  },
});

export const noRemoteControl = defineRule({
  id: "encapsulation/no-remote-control",
  description:
    "The rules for changing an object live in that object, not in a service that sets its fields",
  severity: "warn",
  options: { max: 1 },
  create: ({ options, project, report }) => ({
    class(c) {
      const changes = new Map<
        ts.ClassDeclaration,
        { at: ts.Node; fields: Set<string>; methods: Set<string> }
      >();
      for (const m of c.methods) {
        for (const { target, kind } of writesIn(m.body)) {
          if (isOnThis(target) || kind === "collection") continue;
          const owner = project
            .typeOf(target.expression)
            .getSymbol()
            ?.declarations?.find(ts.isClassDeclaration);
          // Decorated classes are filled in by a framework: entities, DTOs, components.
          if (
            !owner ||
            !project.isOwn(owner) ||
            owner === c.node ||
            ts.getDecorators(owner)?.length
          )
            continue;
          if (
            new ClassModel(owner, project).methods.length ||
            !owner.members.some(ts.isConstructorDeclaration)
          )
            continue;
          const entry = changes.get(owner) ?? {
            at: target,
            fields: new Set(),
            methods: new Set(),
          };
          entry.fields.add(target.name.text);
          entry.methods.add(m.name);
          changes.set(owner, entry);
        }
      }
      for (const [owner, { at, fields, methods }] of changes) {
        if (fields.size > options.max && methods.size > options.max)
          report(
            at,
            `${owner.name?.text}`,
            `${c.name} sets ${[...fields].join(", ")} of ${owner.name?.text} in ${[...methods].join(" and ")}, so nothing keeps them consistent. Give ${owner.name?.text} methods for these changes`,
          );
      }
    },
  }),
});
