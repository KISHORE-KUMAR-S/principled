import ts from "typescript";

export const HOOKS = new Set([
  "ngOnChanges",
  "ngOnInit",
  "ngDoCheck",
  "ngAfterContentInit",
  "ngAfterContentChecked",
  "ngAfterViewInit",
  "ngAfterViewChecked",
  "ngOnDestroy",
]);

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export function lineCount(node: ts.Node) {
  const file = node.getSourceFile();
  const line = (pos: number) => file.getLineAndCharacterOfPosition(pos).line;
  return line(node.end) - line(node.getStart(file)) + 1;
}

const isTable = (node: ts.Node) =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  (ts.isJsxElement(node) && node.openingElement.tagName.getText() === "svg");

/** Over `max` lines, unless most of them are one table, menu or drawing: splitting that makes nothing clearer. Functions over `max` lines inside it do count. */
export function isTooLong(node: ts.Node, max: number): boolean {
  const total = lineCount(node);
  if (total <= max) return false;
  let longest = 0;
  const visit = (n: ts.Node) => {
    if (!isTable(n)) {
      ts.forEachChild(n, visit);
      return;
    }
    let lines = lineCount(n);
    const subtractLongFunctions = (inner: ts.Node) => {
      const isFunction = ts.isFunctionLike(inner) && lineCount(inner) > max;
      if (isFunction) lines -= lineCount(inner);
      else ts.forEachChild(inner, subtractLongFunctions);
    };
    subtractLongFunctions(n);
    longest = Math.max(longest, lines);
  };
  visit(node);
  return longest <= total / 2 || total - longest > max;
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)
  );
}

/** True for `{}`. A comment inside marks it as deliberate, so that doesn't count. */
export function isEmptyBody(body: ts.Block) {
  return body.statements.length === 0 && /^\{\s*\}$/.test(body.getText());
}

/** True when a method was given nothing to do: `{}`, `{ return; }` or `{ return undefined; }`. */
export function doesNothing(body: ts.Block) {
  const [only, ...rest] = body.statements;
  return (
    isEmptyBody(body) ||
    (rest.length === 0 &&
      only !== undefined &&
      ts.isReturnStatement(only) &&
      (!only.expression || only.expression.getText() === "undefined"))
  );
}

export function onlyThrows(body: ts.Block) {
  return (
    body.statements.length === 1 && ts.isThrowStatement(body.statements[0])
  );
}

/** Every `throw` that runs with the body itself. One in a callback runs later, if at all. */
export function throwsIn(body: ts.Node): ts.ThrowStatement[] {
  const found: ts.ThrowStatement[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isThrowStatement(n)) found.push(n);
    ts.forEachChild(n, visit);
  };
  visit(body);
  return found;
}

export function isMethodMember(
  member: ts.TypeElement,
): member is ts.MethodSignature | ts.PropertySignature {
  return (
    ts.isMethodSignature(member) ||
    (ts.isPropertySignature(member) &&
      member.type !== undefined &&
      ts.isFunctionTypeNode(member.type))
  );
}

export interface Branch {
  test: ts.Expression;
  body: ts.Statement;
}

/** The branches of `if … else if …` chains and of one `if` after another, in the order they are written. */
export function branchesIn(block: ts.Block | ts.SourceFile): Branch[] {
  const found: Branch[] = [];
  for (const statement of block.statements) {
    for (
      let n: ts.Statement | undefined = statement;
      n && ts.isIfStatement(n);
      n = n.elseStatement
    ) {
      found.push({ test: n.expression, body: n.thenStatement });
    }
  }
  return found;
}

/** The two sides of `a === b`, or undefined. */
export function equality(
  node: ts.Expression,
): { left: ts.Expression; right: ts.Expression } | undefined {
  const isEqual =
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.EqualsEqualsToken,
    ].includes(node.operatorToken.kind);
  return isEqual ? node : undefined;
}

const CHANGES_COLLECTION =
  /^(push|pop|shift|unshift|splice|set|add|delete|clear)$/;

export interface Write {
  /** The `a.b` that is changed. */
  target: ts.PropertyAccessExpression;
  /** `=` replaces the value; the others change what is already there. */
  kind: "replace" | "adjust" | "collection";
}

/** Every `a.b = …`, `a.b += …`, `a.b++` and `a.b.push(…)` inside a node. */
export function writesIn(node: ts.Node): Write[] {
  const found: Write[] = [];
  const add = (target: ts.Expression, kind: Write["kind"]) => {
    if (ts.isPropertyAccessExpression(target)) found.push({ target, kind });
  };
  walk(node, (n) => {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      add(
        n.left,
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ? "replace"
          : "adjust",
      );
    }
    if (
      (ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) &&
      [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(
        n.operator,
      )
    ) {
      add(n.operand, "adjust");
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      CHANGES_COLLECTION.test(n.expression.name.text)
    ) {
      add(n.expression.expression, "collection");
    }
  });
  return found;
}

export const isOnThis = (target: ts.PropertyAccessExpression) =>
  target.expression.kind === ts.SyntaxKind.ThisKeyword;

/** The `a` in `a.b[0].c`. */
export function rootOf(node: ts.Expression): ts.Expression {
  let n = node;
  while (
    ts.isPropertyAccessExpression(n) ||
    ts.isElementAccessExpression(n) ||
    ts.isNonNullExpression(n) ||
    ts.isParenthesizedExpression(n)
  )
    n = n.expression;
  return n;
}

/** The value tested against fixed names in `x === 'a'`, `x === 'a' || x === 'b'`, `x === 'a' && …` or `x.startsWith('a')`. */
export function testedValue(
  test: ts.Expression,
): { value: ts.Expression; against: ts.Expression } | undefined {
  if (ts.isParenthesizedExpression(test)) return testedValue(test.expression);
  if (
    ts.isBinaryExpression(test) &&
    [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(
      test.operatorToken.kind,
    )
  )
    return testedValue(test.left);
  if (
    ts.isCallExpression(test) &&
    ts.isPropertyAccessExpression(test.expression) &&
    test.expression.name.text === "startsWith" &&
    test.arguments[0]
  ) {
    return { value: test.expression.expression, against: test.arguments[0] };
  }
  const sides = equality(test);
  return sides && { value: sides.left, against: sides.right };
}

export interface NamedFunction {
  name: string;
  nameNode: ts.Node;
  parameters: readonly ts.ParameterDeclaration[];
  body: ts.ConciseBody;
  /** Set when it is a method or an arrow-function field. */
  owner?: ts.ClassDeclaration;
}

/** Functions, methods and arrow functions with a name. Those inside another one belong to it. */
export function namedFunctions(file: ts.SourceFile): NamedFunction[] {
  const found: NamedFunction[] = [];
  const visit = (n: ts.Node) => {
    const value =
      (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) &&
      n.initializer
        ? n.initializer
        : n;
    const isFunction =
      ts.isFunctionDeclaration(value) ||
      ts.isMethodDeclaration(value) ||
      ts.isAccessor(value) ||
      (value !== n &&
        (ts.isArrowFunction(value) || ts.isFunctionExpression(value)));
    if (isFunction && value.body) {
      const nameNode = (n as ts.NamedDeclaration).name ?? n;
      const owner =
        n.parent && ts.isClassDeclaration(n.parent) ? n.parent : undefined;
      found.push({
        name: nameNode === n ? "default" : nameNode.getText(),
        nameNode,
        parameters: value.parameters,
        body: value.body,
        owner,
      });
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

export function some(node: ts.Node, test: (node: ts.Node) => boolean): boolean {
  let found = false;
  walk(node, (n) => {
    if (!found && test(n)) found = true;
  });
  return found;
}

/** What a class extends. Missing in broken code such as `class A extends {}`. */
export const parentOf = (
  node: ts.ClassDeclaration,
): ts.Expression | undefined =>
  node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
    ?.types[0]?.expression;
