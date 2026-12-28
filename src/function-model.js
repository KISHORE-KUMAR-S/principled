import ts from 'typescript';
import { hasModifier, walk } from './ast.js';

/** One top-level function, with the React facts the rules need. */
class FunctionModel {
  constructor({ name, nameNode, node, propsType }, project) {
    this.name = name;
    this.nameNode = nameNode;
    this.node = node;
    this.propsType = propsType ?? node.parameters[0]?.type;
    this.project = project;
  }

  get isComponent() {
    if (!/^[A-Z]/.test(this.name)) return false;
    let hasJsx = false;
    walk(this.node, (n) => {
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) hasJsx = true;
    });
    return hasJsx;
  }

  /** Only Server Components can be async. */
  get isAsync() {
    return hasModifier(this.node, ts.SyntaxKind.AsyncKeyword);
  }

  get stateCount() {
    let count = 0;
    walk(this.node, (n) => {
      if (ts.isCallExpression(n) && /^(React\.)?useState$/.test(n.expression.getText())) count++;
    });
    return count;
  }

  get propCount() {
    const type = this.propsType;
    if (type) {
      const literal = [type, ...this.project.declarationsOf(ts.isTypeReferenceNode(type) ? type : undefined)]
        .map((d) => (ts.isTypeAliasDeclaration(d) ? d.type : d))
        .flatMap((d) => (ts.isIntersectionTypeNode(d) ? d.types : [d]))
        .filter((d) => ts.isTypeLiteralNode(d) || (ts.isInterfaceDeclaration(d) && this.project.isOwn(d)));
      return literal.reduce((sum, d) => sum + d.members.length, 0);
    }
    const first = this.node.parameters[0]?.name;
    return first && ts.isObjectBindingPattern(first) ? first.elements.filter((e) => !e.dotDotDotToken).length : 0;
  }
}

export function functionsIn(file, project) {
  const found = [];
  const add = (name, nameNode, value, propsType) => {
    const fn = unwrap(value);
    if (fn?.body) found.push(new FunctionModel({ name, nameNode, node: fn, propsType }, project));
  };
  for (const s of file.statements) {
    if (ts.isFunctionDeclaration(s)) add(s.name?.text ?? 'Default', s.name ?? s, s);
    if (ts.isExportAssignment(s)) add('Default', s, s.expression);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        // const Card: React.FC<Props> = …
        const props = d.type && ts.isTypeReferenceNode(d.type) ? d.type.typeArguments?.[0] : undefined;
        if (d.initializer && ts.isIdentifier(d.name)) add(d.name.text, d.name, d.initializer, props);
      }
    }
  }
  return found;
}

/** Finds the function inside wrappers such as memo(forwardRef(…)). */
function unwrap(node) {
  if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
  const isWrapper = ts.isCallExpression(node) && /^(React\.)?(memo|forwardRef|observer)$/.test(node.expression.getText());
  return isWrapper && node.arguments[0] ? unwrap(node.arguments[0]) : undefined;
}
