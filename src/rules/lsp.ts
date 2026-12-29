import ts from "typescript";
import {
  HOOKS,
  doesNothing,
  isOnThis,
  onlyThrows,
  rootOf,
  some,
  throwsIn,
  walk,
  writesIn,
} from "../ast.ts";
import { ClassModel, type Method } from "../class-model.ts";
import { defineRule } from "../types.ts";

const inherited = (c: ClassModel, name: string) =>
  c.ancestors.map((a) => a.method(name)).find(Boolean);

function returnsNull(body: ts.Block) {
  const [only, ...rest] = body.statements;
  return (
    rest.length === 0 &&
    only !== undefined &&
    ts.isReturnStatement(only) &&
    only.expression?.kind === ts.SyntaxKind.NullKeyword
  );
}

/** Stand-ins for tests switch methods off on purpose. */
const IN_TESTS = /(^|\/)(tests?|e2e|fixtures)\//;

const returnTypeOf = (member: ts.ClassElement | undefined) =>
  member && ts.isFunctionLike(member)
    ? (member.type ?? ts.getJSDocReturnType(member))
    : undefined;

/** The answers a type allows: the parts of a union, also inside a Promise. */
function answersOf(type: ts.TypeNode): ts.TypeNode[] {
  if (ts.isUnionTypeNode(type)) return type.types.flatMap(answersOf);
  if (ts.isParenthesizedTypeNode(type)) return answersOf(type.type);
  if (
    ts.isTypeReferenceNode(type) &&
    type.typeName.getText() === "Promise" &&
    type.typeArguments
  )
    return type.typeArguments.flatMap(answersOf);
  return [type];
}

const valuesOf = (e: ts.Expression): ts.Expression[] =>
  ts.isConditionalExpression(e)
    ? [...valuesOf(e.whenTrue), ...valuesOf(e.whenFalse)]
    : [e];

/** True when `null` or `undefined` is a normal answer of the inherited method, by its type or by what it returns. */
function canAnswer(inherited: ts.ClassElement | undefined, answer: string) {
  const type = returnTypeOf(inherited);
  if (type)
    return answersOf(type).some(
      (t) =>
        t.getText() === answer ||
        (ts.isJSDocNullableType(t) && answer === "null"), // `?string`
    );
  let found = false;
  const visit = (n: ts.Node) => {
    if (ts.isReturnStatement(n) && n.expression)
      found ||= valuesOf(n.expression).some((v) => v.getText() === answer);
    if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  if (inherited) ts.forEachChild(inherited, visit);
  return found;
}

/** What `{ return null; }` or `{ return undefined; }` answers. */
function onlyAnswer(body: ts.Block) {
  const [only] = body.statements;
  return only && ts.isReturnStatement(only)
    ? only.expression?.getText()
    : undefined;
}

const callsSuper = (m: Method) => {
  let calls = false;
  walk(m.body, (n) => {
    if (
      ts.isPropertyAccessExpression(n) &&
      n.expression.kind === ts.SyntaxKind.SuperKeyword &&
      n.name.text === m.name
    )
      calls = true;
  });
  return calls;
};

export const noRefusedOverride = defineRule({
  id: "lsp/no-refused-override",
  description: "A subclass does not switch off a method it inherits",
  severity: "error",
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      if (IN_TESTS.test(project.relative(c.node.getSourceFile().fileName)))
        return;
      for (const m of c.methods) {
        if (HOOKS.has(m.name) || !ts.isBlock(m.body)) continue;
        const base = inherited(c, m.name);
        const declared = c.ancestors.map((a) => a.member(m.name)).find(Boolean);
        const isPlaceholder =
          base &&
          ts.isBlock(base.body) &&
          (base.body.statements.length === 0 ||
            doesNothing(base.body) ||
            onlyThrows(base.body));
        const refuses =
          onlyThrows(m.body) &&
          declared !== undefined &&
          returnTypeOf(declared)?.kind !== ts.SyntaxKind.NeverKeyword &&
          !(base && ts.isBlock(base.body) && onlyThrows(base.body));
        const ignores =
          base !== undefined &&
          !isPlaceholder &&
          !canAnswer(declared, onlyAnswer(m.body) ?? "") &&
          (doesNothing(m.body) || returnsNull(m.body));
        if (refuses || ignores) {
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} ${refuses ? "only throws" : "does nothing"}, so ${c.name} can't stand in for its base class. Move the method out of the base class, or stop extending it`,
          );
        }
      }
    },
  }),
});

export const callSuperHook = defineRule({
  id: "lsp/call-super-hook",
  description: "An overridden Angular lifecycle hook calls the inherited one",
  severity: "error",
  options: {},
  create: ({ report }) => ({
    class(c) {
      for (const m of c.methods) {
        const base = HOOKS.has(m.name) && inherited(c, m.name);
        if (
          !base ||
          !ts.isBlock(base.body) ||
          base.body.statements.length === 0
        )
          continue;
        if (!callsSuper(m))
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} never calls super.${m.name}(), so the base class's work is skipped. Call it first`,
          );
      }
    },
  }),
});

export const noStricterOverride = defineRule({
  id: "lsp/no-stricter-override",
  description:
    "An overriding method accepts everything the inherited one accepts",
  severity: "warn",
  options: {},
  create({ report }) {
    const throwsSometimes = (m: Method) =>
      throwsIn(m.body).some(
        (t) =>
          ts.findAncestor(t, (a) => a === m.body || ts.isIfStatement(a)) !==
          m.body,
      );
    return {
      class(c) {
        for (const m of c.methods) {
          const base = inherited(c, m.name);
          if (
            !base ||
            !ts.isBlock(base.body) ||
            doesNothing(base.body) ||
            onlyThrows(base.body)
          )
            continue;
          let baseThrows = false;
          walk(base.body, (n) => {
            if (ts.isThrowStatement(n)) baseThrows = true;
          });
          if (!baseThrows && throwsSometimes(m))
            report(
              m.node.name,
              `${c.name}.${m.name}`,
              `${c.name}.${m.name} throws where the inherited method never does, so code written for the base class can break. Keep the same rules in both`,
            );
        }
      },
    };
  },
});

export const noSurprisingOverride = defineRule({
  id: "lsp/no-surprising-override",
  description:
    "An overriding method does not also change inherited state that the original leaves alone",
  severity: "warn",
  options: {},
  create({ report }) {
    const changed = (m: Method) =>
      new Set(
        writesIn(m.body)
          .filter((w) => isOnThis(w.target))
          .map((w) => w.target.name.text),
      );
    return {
      class(c) {
        for (const m of c.methods) {
          const base = inherited(c, m.name);
          if (!base) continue;
          const expected = changed(base);
          const inheritedState = new Set(
            c.ancestors.flatMap((a) =>
              a.methods.flatMap((x) => [...changed(x)]),
            ),
          );
          const extra = [...changed(m)].filter(
            (name) => inheritedState.has(name) && !expected.has(name),
          );
          if (expected.size && extra.length)
            report(
              m.node.name,
              `${c.name}.${m.name}`,
              `${c.name}.${m.name} also changes ${extra.join(" and ")}, which the inherited method leaves alone. Don't extend a class whose rules differ`,
            );
        }
      },
    };
  },
});

const parametersOf = (m: Method) =>
  ts.isMethodDeclaration(m.node)
    ? m.node.parameters.map((p) => p.name.getText())
    : [];

/** Whether a method changes something it was given, also through `const { items } = given`. */
function changesArgument(m: Method): string | undefined {
  const given = new Map(parametersOf(m).map((p) => [p, p]));
  walk(m.body, (n) => {
    if (!ts.isVariableDeclaration(n) || !n.initializer) return;
    const from = rootOf(n.initializer);
    const source = ts.isIdentifier(from) && given.get(from.text);
    if (!source) return;
    if (ts.isIdentifier(n.name)) given.set(n.name.text, source);
    if (ts.isObjectBindingPattern(n.name))
      for (const e of n.name.elements) given.set(e.name.getText(), source);
  });
  let changed: string | undefined;
  const check = (target: ts.Expression) => {
    const root = rootOf(target);
    if (root !== target && ts.isIdentifier(root))
      changed ??= given.get(root.text);
  };
  for (const { target } of writesIn(m.body)) check(target);
  walk(m.body, (n) => {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ts.isElementAccessExpression(n.left)
    )
      check(n.left);
  });
  return changed;
}

export const noChangedArgument = defineRule({
  id: "lsp/no-changed-argument",
  description:
    "One implementation does not change its argument when the others leave it alone",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      for (const m of c.methods) {
        const changed = changesArgument(m);
        if (!changed) continue;
        const others = project
          .siblingsOf(c.node, m.name)
          .map((s) => new ClassModel(s, project).method(m.name))
          .filter((o) => o !== undefined);
        if (others.length && !others.some(changesArgument))
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} changes ${changed}, which the other implementations leave alone. Return a new value instead`,
          );
      }
    },
  }),
});

export const noNarrowedArgument = defineRule({
  id: "lsp/no-narrowed-argument",
  description:
    "An implementation accepts everything its contract promises to accept",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    class(c) {
      for (const m of c.methods) {
        if (
          !project
            .contractsOf(c.node)
            .some((d) => d.members.some((x) => x.name?.getText() === m.name))
        )
          continue;
        const given = new Set(parametersOf(m));
        const isGiven = (n: ts.Node) => given.has(n.getText());
        const casts = some(
          m.body,
          (n) =>
            ts.isAsExpression(n) &&
            isGiven(n.expression) &&
            ts.isTypeReferenceNode(n.type) &&
            n.type.getText() !== "const",
        );
        const refusesIn = (x: Method) => {
          const names = new Set(parametersOf(x));
          return some(
            x.body,
            (n) =>
              ts.isIfStatement(n) &&
              some(
                n.expression,
                (e) => ts.isIdentifier(e) && names.has(e.text),
              ) &&
              some(n.thenStatement, ts.isThrowStatement),
          );
        };
        const others = project
          .siblingsOf(c.node, m.name)
          .map((s) => new ClassModel(s, project).method(m.name))
          .filter((o) => o !== undefined);
        const refuses =
          others.length > 0 && refusesIn(m) && !others.some(refusesIn);
        if (casts || refuses)
          report(
            m.node.name,
            `${c.name}.${m.name}`,
            `${c.name}.${m.name} ${casts ? "only works for one kind of argument" : "refuses arguments that the other implementations accept"}, so it can't be used wherever its contract is. Make the contract say what is allowed`,
          );
      }
    },
  }),
});

const NATIVE_PROPS = new Set([
  "disabled",
  "onClick",
  "onChange",
  "onBlur",
  "value",
  "checked",
  "type",
  "href",
  "name",
  "required",
  "readOnly",
]);

export const noDroppedProp = defineRule({
  id: "lsp/no-dropped-prop",
  description:
    "A component that stands in for an HTML element passes on the props it takes out",
  severity: "warn",
  options: {},
  create: ({ project, report }) => ({
    function(f) {
      const type = f.propsType;
      const [props] = f.node.parameters;
      if (
        !f.isComponent ||
        !type ||
        !props ||
        !ts.isObjectBindingPattern(props.name)
      )
        return;
      const text = [
        type,
        ...project.declarationsOf(
          ts.isTypeReferenceNode(type) ? type : undefined,
        ),
      ]
        .map((d) => d.getText())
        .join();
      if (
        !/HTMLAttributes|ComponentProps/.test(text) ||
        !props.name.elements.some((e) => e.dotDotDotToken)
      )
        return;
      const own = new Set(f.props.map((p) => p.name?.getText()));
      for (const e of props.name.elements) {
        const name = (e.propertyName ?? e.name).getText();
        if (e.dotDotDotToken || !NATIVE_PROPS.has(name) || own.has(name))
          continue;
        if (
          !some(
            f.node,
            (n) => ts.isJsxAttribute(n) && n.name.getText() === name,
          )
        )
          report(
            e,
            `${f.name}.${name}`,
            `${f.name} accepts ${name} but never gives it to the element, so it doesn't behave like the element it replaces. Pass it on`,
          );
      }
    },
  }),
});
