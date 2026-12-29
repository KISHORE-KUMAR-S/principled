import ts from "typescript";
import {
  lineCount,
  namedFunctions,
  rootOf,
  testedValue,
  walk,
} from "../ast.ts";
import type { Project } from "../project.ts";
import { defineRule } from "../types.ts";

export const noScatteredSwitch = defineRule({
  id: "ocp/no-scattered-switch",
  description: "The same set of cases is not switched on in many places",
  severity: "warn",
  options: { maxSwitches: 2, minCases: 3 },
  create({ options, project, report }) {
    const byType = new Map<string, ts.SwitchStatement[]>();
    return {
      node(node) {
        if (!ts.isSwitchStatement(node)) return;
        const cases = node.caseBlock.clauses.filter(ts.isCaseClause);
        if (cases.length < options.minCases) return;
        const type = project.typeOf(node.expression);
        const members = (type.isUnion() ? type.types : []).filter(
          (t) => t.flags & ts.TypeFlags.Literal,
        );
        if (members.length < options.minCases) return;
        const key = members
          .map((t) => project.typeName(t))
          .sort()
          .join(" | ");
        byType.set(key, [...(byType.get(key) ?? []), node]);
      },
      finish() {
        for (const [key, nodes] of byType) {
          if (nodes.length <= options.maxSwitches) continue;
          const others = nodes.slice(1).map((n) => {
            const file = n.getSourceFile();
            return `${project.relative(file.fileName)}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
          });
          report(
            nodes[0],
            key,
            `${nodes.length} switches use the same cases, so a new case means editing all of them. Keep one table or class per case. Also at ${others.join(", ")}`,
          );
        }
      },
    };
  },
});

/** A name that says which kind of thing it is, so each value tends to bring its own behaviour. */
const KIND_NAME =
  /(action|command|mode|type|kind|category|channel|method|format|provider|role|tier|level|plan|shape|strategy)$/i;

/** More than handing back a fixed value: such a lookup is fine to extend in place. */
function doesWork(node: ts.Node) {
  let works = false;
  walk(node, (n) => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) works = true;
    if (
      ts.isBinaryExpression(n) &&
      [
        ts.SyntaxKind.AsteriskToken,
        ts.SyntaxKind.SlashToken,
        ts.SyntaxKind.PlusToken,
        ts.SyntaxKind.MinusToken,
      ].includes(n.operatorToken.kind)
    )
      works = true;
  });
  return works;
}

export const noTypeChain = defineRule({
  id: "ocp/no-type-chain",
  description:
    "Behaviour for each kind of thing is not one long if/else or switch on its name",
  severity: "warn",
  options: { max: 3, maxKinds: 2, ignore: "(key|code)$" },
  create({ options, project, report }) {
    const check = (
      node: ts.Node,
      value: ts.Expression,
      bodies: ts.Node[],
      names: string[],
      isSwitch: boolean,
    ) => {
      const name = value.getText();
      if (/^(req|request|ctx\.req|options|init|config)\.method$/.test(name))
        return;
      if (isFixedSet(names) || isLibraryKind(value, project)) return;
      // Several branches for one name, each with another condition, are not several kinds.
      const kinds = new Set(names).size;
      const others = isSwitch ? 0 : bodies.length - names.length;
      if (kinds < Math.min(names.length, options.maxKinds + 1)) return;
      if (new RegExp(options.ignore).test(name)) return;
      // Narrowing a union of object types is how TypeScript models alternatives, for example a reducer's action.
      if (
        ts.isPropertyAccessExpression(value) &&
        project.typeOf(value.expression).isUnion()
      )
        return;
      if (bodies.every(onlyCreates)) return; // a factory is the one place that has to know every kind
      const isKind =
        KIND_NAME.test(name) &&
        bodies.filter(doesWork).length > options.maxKinds;
      if (isKind || (!isSwitch && kinds + others > options.max)) {
        report(
          node,
          `${name} (${bodies.length})`,
          `${bodies.length} branches on ${name}, so a new kind means editing this code. Use a lookup or one class per kind`,
        );
      }
    };
    return {
      node(node) {
        if (ts.isSwitchStatement(node)) {
          const cases = node.caseBlock.clauses
            .filter(ts.isCaseClause)
            .filter(
              (c) =>
                ts.isStringLiteralLike(c.expression) ||
                ts.isPropertyAccessExpression(c.expression),
            );
          if (isExhaustive(node.caseBlock.clauses.find(ts.isDefaultClause)))
            return;
          check(
            node,
            node.expression,
            cases.filter((c) => c.statements.length > 0),
            cases.map((c) => textOf(c.expression)),
            true,
          );
        }
        if (!ts.isBlock(node) && !ts.isSourceFile(node)) return;
        for (const { value, bodies, names, otherwise } of chainsIn(
          node,
          project,
        )) {
          if (bodies.length > 1 && !isExhaustive(otherwise))
            check(
              value,
              value,
              otherwise && doesWork(otherwise)
                ? [...bodies, otherwise]
                : bodies,
              names,
              false,
            );
        }
      },
    };
  },
});

/** Sets that no project adds a kind to. */
const FIXED_SETS = [
  /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|CONNECT|TRACE)$/,
  /^(true|false|null|undefined)$/,
  /^(string|text|number|integer|bigint|float|double|decimal|boolean|object|array|json|null|undefined|date|time|date-?time|timestamp)$/i,
  /^(trace|debug|verbose|log|info|success|warn|warning|error|fatal)$/i,
  /^(create|read|update|delete)$/i,
  /^(millisecond|second|minute|hour|day|week|month|quarter|year)s?$/i,
  /^(left|center|middle|right|top|bottom|justify)$/i,
  /^h[1-6]$/i,
  /^(win32|darwin|linux|android|freebsd|openbsd|sunos|aix)$/,
  /^(x64|ia32|arm|arm64|riscv64|s390x|ppc64|loong64|mips|mipsel)$/,
];

/** `CallExpression` and `JSXElement`: the grammar of a language decides which nodes there are. */
const SYNTAX_NODE =
  /^(TS|JSX)?([A-Z][A-Za-z]*)?(Expression|Statement|Declaration|Declarator|Pattern|Identifier|Literal|JSXElement|JSXFragment)$/;

const isFixedSet = (names: string[]) => {
  const last = names.map((n) => n.split(".").at(-1) ?? n);
  return (
    last.some((n) => SYNTAX_NODE.test(n)) ||
    FIXED_SETS.some((set) => last.every((n) => set.test(n)))
  );
};

/** A library says which kinds `part.type` can be, so the project can't add one. */
function isLibraryKind(value: ts.Expression, project: Project): boolean {
  if (!ts.isPropertyAccessExpression(value)) return false;
  const declarations = project.declarationsOf(value.name);
  return (
    declarations.length > 0 &&
    declarations.every((d) =>
      d.getSourceFile().fileName.includes("/node_modules/"),
    ) &&
    project.declaredTypeOf(value).isUnion()
  );
}

const textOf = (name: ts.Expression) =>
  ts.isStringLiteralLike(name) ? name.text : name.getText();

/** `default: x satisfies never`: the compiler already points out every place that misses a new kind. */
const isExhaustive = (otherwise: ts.Node | undefined) =>
  otherwise !== undefined &&
  /\bsatisfies never\b|:\s*never\b|\bassert(Never|Unreachable|Exhaustive)\b/.test(
    otherwise.getText(),
  );

/** `return new X()`, `return createX()` or a throw, also after loading the module it needs. */
function onlyCreates(body: ts.Node): boolean {
  let statements: readonly ts.Statement[] = [body as ts.Statement];
  if (ts.isCaseClause(body) || ts.isBlock(body)) statements = body.statements;
  const [block] = statements;
  if (statements.length === 1 && block !== body && ts.isBlock(block))
    return onlyCreates(block);
  const last = statements.at(-1);
  if (!last || !statements.slice(0, -1).every(ts.isVariableStatement))
    return false;
  if (ts.isThrowStatement(last)) return statements.length === 1;
  const made = ts.isReturnStatement(last) ? last.expression : undefined;
  return (
    made !== undefined &&
    (ts.isNewExpression(made) ||
      (ts.isCallExpression(made) &&
        /(^|\.)(create|make)[A-Z]\w*$/.test(made.expression.getText())))
  );
}

interface Chain {
  value: ts.Expression;
  bodies: ts.Node[];
  /** What happens when none of the names match: the last `else`, or the return after the last `if`. */
  otherwise?: ts.Node;
  isParser?: boolean;
  names: string[];
}

/** `ch === "{"`: the characters of a language are fixed, so a parser has to test each one. */
const isPunctuation = (node: ts.Expression) =>
  ts.isStringLiteralLike(node) && /^\W{1,2}$/.test(node.text);

/** The runs of `if` that test one value against fixed names. */
function chainsIn(block: ts.Block | ts.SourceFile, project: Project): Chain[] {
  const chains = new Map<string, Chain>();
  let last: Chain | undefined;
  for (const statement of block.statements) {
    if (!ts.isIfStatement(statement)) {
      if (last && !last.otherwise && ts.isReturnStatement(statement))
        last.otherwise = statement;
      last = undefined;
      continue;
    }
    for (
      let n: ts.Statement | undefined = statement;
      n;
      n = ts.isIfStatement(n) ? n.elseStatement : undefined
    ) {
      if (!ts.isIfStatement(n)) {
        if (last) last.otherwise = n;
        break;
      }
      const tested = testedValue(n.expression);
      last = undefined;
      if (
        !tested ||
        ts.isTypeOfExpression(tested.value) || // JavaScript has a fixed set of types
        !(
          ts.isStringLiteralLike(tested.against) ||
          isEnumMember(tested.against, project)
        )
      )
        continue;
      const key = tested.value.getText();
      last = chains.get(key) ?? { value: tested.value, bodies: [], names: [] };
      last.bodies.push(n.thenStatement);
      last.names.push(textOf(tested.against));
      if (isPunctuation(tested.against)) last.isParser = true;
      chains.set(key, last);
    }
  }
  return [...chains.values()].filter((c) => !c.isParser);
}

function isEnumMember(node: ts.Expression, project: Project) {
  return (
    ts.isPropertyAccessExpression(node) &&
    project.declarationsOf(node.name).some(ts.isEnumMember)
  );
}

export const noRepeatedKindCheck = defineRule({
  id: "ocp/no-repeated-kind-check",
  description: "Several functions do not each test the same kind",
  severity: "warn",
  options: { max: 1 },
  create({ options, project, report }) {
    const places = new Map<
      string,
      { at: ts.Node; value: string; functions: Set<string> }
    >();
    const add = (value: ts.Expression, functionName: string) => {
      if (!KIND_NAME.test(value.getText())) return;
      if (
        ts.isPropertyAccessExpression(value) &&
        project.typeOf(value.expression).isUnion()
      )
        return;
      const type = project.declaredTypeOf(value);
      if (
        !type.isUnion() ||
        !type.types.every(
          (t) =>
            t.flags &
            (ts.TypeFlags.StringLiteral |
              ts.TypeFlags.EnumLiteral |
              ts.TypeFlags.Undefined),
        )
      )
        return;
      const key = type.types
        .map((t) => project.typeName(t))
        .sort()
        .join();
      const entry = places.get(key) ?? {
        at: value,
        value: value.getText(),
        functions: new Set(),
      };
      entry.functions.add(functionName);
      places.set(key, entry);
    };
    return {
      file(file) {
        for (const f of namedFunctions(file)) {
          walk(f.body, (n) => {
            if (ts.isBlock(n))
              for (const c of chainsIn(n, project))
                if (c.bodies.length > 1 && !c.bodies.every(onlyCreates))
                  add(c.value, f.name);
            if (
              ts.isSwitchStatement(n) &&
              n.caseBlock.clauses.length > 2 &&
              !n.caseBlock.clauses.filter(ts.isCaseClause).every(onlyCreates)
            )
              add(n.expression, f.name);
          });
        }
      },
      finish() {
        for (const { at, value, functions } of places.values()) {
          if (functions.size > options.max)
            report(
              at,
              value,
              `${[...functions].join(" and ")} each test ${value}, so a new kind means editing all of them. Keep what differs in one table or class per kind`,
            );
        }
      },
    };
  },
});

const STATE_FLAG =
  /(ing|ed|Open|Active|Visible|Valid|Empty|New|Last|First|Mobile|Dark)$/;

export const noModeFlags = defineRule({
  id: "ocp/no-mode-flags",
  description:
    "A component does not take one yes/no input for every place it is used in",
  severity: "warn",
  options: { max: 2 },
  create({ options, report }) {
    const check = (node: ts.Node, name: string, flags: string[]) => {
      const groups = new Map<string, string[]>();
      for (const flag of flags) {
        const prefix = flag.match(/^(for|as|in|is)[A-Z]/)?.[1];
        if (prefix && !(prefix === "is" && STATE_FLAG.test(flag)))
          groups.set(prefix, [...(groups.get(prefix) ?? []), flag]);
      }
      for (const group of groups.values()) {
        if (group.length > options.max)
          report(
            node,
            name,
            `${name} has a flag for each use (${group.join(", ")}), so a new use means editing it. Let the user of the component pass in what differs`,
          );
      }
    };
    return {
      class(c) {
        if (!c.isView) return;
        check(
          c.node.name ?? c.node,
          c.name,
          c.inputs
            .filter(
              (i) =>
                /^(true|false)$/.test(i.initializer?.getText() ?? "") ||
                /boolean/.test(i.getText()),
            )
            .map((i) => i.name.getText()),
        );
      },
      function(f) {
        if (f.isComponent)
          check(
            f.nameNode,
            f.name,
            f.props
              .filter(
                (p) =>
                  ts.isPropertySignature(p) &&
                  p.type?.kind === ts.SyntaxKind.BooleanKeyword,
              )
              .map((p) => p.name?.getText() ?? ""),
          );
      },
    };
  },
});

export const noFilterChain = defineRule({
  id: "ocp/no-filter-chain",
  description: "Optional filters are a list of tests, not one `if` each",
  severity: "warn",
  options: { max: 3 },
  create: ({ options, report }) => ({
    node(node) {
      if (!ts.isBlock(node)) return;
      const byRoot = new Map<string, ts.IfStatement[]>();
      for (const s of node.statements) {
        // if (criteria.city && job.city !== criteria.city) return false;
        if (
          !ts.isIfStatement(s) ||
          !ts.isBinaryExpression(s.expression) ||
          s.expression.operatorToken.kind !==
            ts.SyntaxKind.AmpersandAmpersandToken
        )
          continue;
        const { left } = s.expression;
        const then = ts.isBlock(s.thenStatement)
          ? s.thenStatement.statements[0]
          : s.thenStatement;
        if (
          !ts.isPropertyAccessExpression(left) ||
          !then ||
          !ts.isReturnStatement(then) ||
          then.expression?.kind !== ts.SyntaxKind.FalseKeyword
        )
          continue;
        const root = rootOf(left).getText();
        byRoot.set(root, [...(byRoot.get(root) ?? []), s]);
      }
      for (const [root, tests] of byRoot) {
        if (tests.length > options.max)
          report(
            tests[0],
            `${root} (${tests.length})`,
            `${tests.length} filters are written out one by one, so a new one means editing this function. Keep a list of tests and check them all`,
          );
      }
    },
  }),
});

/** The code with every name, number and text replaced, so copies that differ only in those look the same. */
const shapeOf = (node: ts.Node) =>
  node
    .getText()
    .replace(/(['"`])(?:(?!\1).)*\1/g, "T")
    .replace(/\b(?!if|else|return|new|null|undefined)[A-Za-z_$][\w$]*\b/g, "N")
    .replace(/\b\d+(\.\d+)?\b/g, "0")
    .replace(/\s+/g, "");

export const noCopiedBranch = defineRule({
  id: "ocp/no-copied-branch",
  description: "The same block is not copied for every item",
  severity: "warn",
  options: { max: 3, minLines: 4 },
  create: ({ options, report }) => ({
    node(node) {
      if (!ts.isBlock(node)) return;
      const byShape = new Map<string, ts.Statement[]>();
      for (const s of node.statements) {
        if (ts.isIfStatement(s) && lineCount(s) >= options.minLines)
          byShape.set(shapeOf(s), [...(byShape.get(shapeOf(s)) ?? []), s]);
      }
      for (const copies of byShape.values()) {
        if (copies.length > options.max)
          report(
            copies[0],
            `copied if (${copies.length})`,
            `${copies.length} blocks here differ only in their names, so a new item means another copy. Loop over a list of the items`,
          );
      }
    },
  }),
});
