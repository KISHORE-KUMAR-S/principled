import ts from 'typescript';

export const HOOKS = new Set([
  'ngOnChanges', 'ngOnInit', 'ngDoCheck', 'ngAfterContentInit', 'ngAfterContentChecked',
  'ngAfterViewInit', 'ngAfterViewChecked', 'ngOnDestroy',
]);

export function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export function lineCount(node) {
  const file = node.getSourceFile();
  const line = (pos) => file.getLineAndCharacterOfPosition(pos).line;
  return line(node.end) - line(node.getStart(file)) + 1;
}

export function hasModifier(node, kind) {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

/** True for `{}`. A comment inside marks it as deliberate, so that doesn't count. */
export function isEmptyBody(body) {
  return body.statements.length === 0 && /^\{\s*\}$/.test(body.getText());
}

/** True when a method was given nothing to do: `{}`, `{ return; }` or `{ return undefined; }`. */
export function doesNothing(body) {
  const [only, ...rest] = body.statements;
  return isEmptyBody(body) || (rest.length === 0 && only !== undefined && ts.isReturnStatement(only) && (!only.expression || only.expression.getText() === 'undefined'));
}

export function onlyThrows(body) {
  return body.statements.length === 1 && ts.isThrowStatement(body.statements[0]);
}

export function isMethodMember(member) {
  return ts.isMethodSignature(member) || (ts.isPropertySignature(member) && Boolean(member.type) && ts.isFunctionTypeNode(member.type));
}
