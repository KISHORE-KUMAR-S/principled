import ts from 'typescript';

export const HOOKS = new Set([
  'ngOnChanges', 'ngOnInit', 'ngDoCheck', 'ngAfterContentInit', 'ngAfterContentChecked',
  'ngAfterViewInit', 'ngAfterViewChecked', 'ngOnDestroy',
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

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

/** True for `{}`. A comment inside marks it as deliberate, so that doesn't count. */
export function isEmptyBody(body: ts.Block) {
  return body.statements.length === 0 && /^\{\s*\}$/.test(body.getText());
}

/** True when a method was given nothing to do: `{}`, `{ return; }` or `{ return undefined; }`. */
export function doesNothing(body: ts.Block) {
  const [only, ...rest] = body.statements;
  return isEmptyBody(body) || (rest.length === 0 && only !== undefined && ts.isReturnStatement(only) && (!only.expression || only.expression.getText() === 'undefined'));
}

export function onlyThrows(body: ts.Block) {
  return body.statements.length === 1 && ts.isThrowStatement(body.statements[0]);
}

export function isMethodMember(member: ts.TypeElement): member is ts.MethodSignature | ts.PropertySignature {
  return ts.isMethodSignature(member) || (ts.isPropertySignature(member) && member.type !== undefined && ts.isFunctionTypeNode(member.type));
}
