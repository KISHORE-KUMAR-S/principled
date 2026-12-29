import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { isMethodMember, walk } from "./ast.ts";
import { WHILE_LOADING, checkMemory } from "./memory.ts";

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "public",
  "__tests__",
  "__mocks__",
]);
// Tests often have a longer ending: `.e2e-spec.ts`, `.servertest.ts`.
const SOURCE =
  /(?<!\.d|\.[\w-]*(spec|test|e2e)|\.stories|\.min|\.config)\.[cm]?[jt]sx?$/;

// A library's file copied into the project follows that library's design.
const COPIED = /@license[\s\S]*Copyright (Google|Meta|Facebook|Microsoft)/;

const BUNDLED =
  /^\s*(var __(commonJS|esm|export|toESM|defProp)\w* = |function __webpack_require__\()/m;

/** Written by a tool: bundled, minified, or marked as generated at the top. */
function isGenerated(text: string, fileName: string): boolean {
  if (/\/cjs\/[^/]+\.(production|development)\.js$/.test(fileName)) return true;
  const start = ts.getShebang(text)?.length ?? 0;
  const header = (ts.getLeadingCommentRanges(text, start) ?? [])
    .map((c) => text.slice(c.pos, c.end))
    .join("\n");
  if (/@generated\b|\bDO NOT (EDIT|MODIFY)\b/.test(header)) return true;
  return isBundled(text);
}

function isBundled(text: string): boolean {
  if (BUNDLED.test(text)) return true;
  // Lines that hold many statements. One long string or picture doesn't count.
  const minified = text
    .split("\n")
    .filter((l) => l.length > 1000 && (l.match(/[;{}]/g)?.length ?? 0) > 40);
  return minified.join("").length > text.length / 2;
}

/** Far more than people write by hand, and well below what overflows the stack. */
const MAX_DEPTH = 250;

/** Without recursion, because it looks for what recursion can't handle. */
function isTooDeep(text: string, name: string): boolean {
  let level: ts.Node[];
  try {
    level = [ts.createSourceFile(name, text, ts.ScriptTarget.Latest)];
  } catch (e) {
    if (e instanceof RangeError) return true;
    throw e;
  }
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_DEPTH) return true;
    const next: ts.Node[] = [];
    for (const n of level) ts.forEachChild(n, (c) => void next.push(c));
    level = next;
  }
  return false;
}

/** A file that is linted partly or not at all. */
export interface Unchecked {
  file: string;
  line: number;
  column: number;
  message: string;
}

/** The files being linted, and the type information behind them. */
export class Project {
  readonly cwd: string;
  readonly files: ts.SourceFile[];
  /** How much source code is checked. */
  readonly characters: number;
  /** Code that a tool wrote or another project owns, so its design isn't checked. */
  readonly skipped: string[];
  /** What a clean result would otherwise hide. */
  readonly unchecked: Unchecked[];
  readonly skipsDeepFiles: boolean;
  readonly #options: ts.CompilerOptions;
  readonly #checker: ts.TypeChecker;
  readonly #own: Set<string>;
  #classes?: ts.ClassDeclaration[];

  constructor({
    cwd,
    paths,
    ignore,
    skipDeepFiles = false,
  }: {
    cwd: string;
    paths: string[];
    ignore: string[];
    /** Leaves out files nested so deeply that they overflow the stack. */
    skipDeepFiles?: boolean;
  }) {
    this.cwd = cwd;
    this.skipsDeepFiles = skipDeepFiles;
    this.#options = readCompilerOptions(cwd);
    const ignored = ignore.map((p) => path.resolve(cwd, p));
    const isIgnored = (file: string) =>
      ignored.some((i) => file === i || file.startsWith(i + path.sep));
    const names = [
      ...new Set(paths.flatMap((p) => findSources(path.resolve(cwd, p)))),
    ].filter((f) => !isIgnored(f));
    // Decided on the text, because parsing a few hundred bundles takes gigabytes.
    const ours: string[] = [];
    const skipped: string[] = [];
    const bundled = new Set<string>();
    let characters = 0;
    for (const name of names) {
      const text = ts.sys.readFile(name) ?? "";
      const isOurs =
        !COPIED.test(text.slice(0, 600)) && !isGenerated(text, posix(name));
      (isOurs ? ours : skipped).push(posix(name));
      if (isOurs) characters += text.length;
      if (!isOurs && isBundled(text)) bundled.add(posix(name));
    }
    this.#own = new Set(ours);
    this.characters = characters;
    this.skipped = skipped.map((f) => this.relative(f)).sort();
    const host = ts.createCompilerHost(this.#options);
    host.jsDocParsingMode = ts.JSDocParsingMode.ParseForTypeErrors;
    // Generated types still help to check the code that imports them. A bundle has none.
    const parse = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...rest) => {
      checkMemory(WHILE_LOADING, characters);
      return bundled.has(name) ? undefined : parse(name, ...rest);
    };
    const deep = new Set<string>();
    if (skipDeepFiles) {
      const read = host.getSourceFile.bind(host);
      host.getSourceFile = (name, ...rest) => {
        const text = ts.sys.readFile(name);
        if (text === undefined || !isTooDeep(text, name))
          return read(name, ...rest);
        deep.add(name);
        return undefined;
      };
    }
    const program = ts.createProgram(ours, this.#options, host);
    this.#checker = program.getTypeChecker();
    this.files = program
      .getSourceFiles()
      .filter((f) => this.#own.has(f.fileName));
    this.unchecked = [
      ...[...this.#own]
        .filter((name) => !program.getSourceFile(name))
        .map((name) => ({
          file: this.relative(name),
          line: 1,
          column: 1,
          message: deep.has(name)
            ? "This file is nested too deeply to check. Split it, or add it to `ignore` if it is generated"
            : "This file could not be read, so it was not checked. Fix its permissions, or add it to `ignore`",
        })),
      ...this.files.flatMap((f) => this.#syntaxError(program, f) ?? []),
    ];
  }

  #syntaxError(
    program: ts.Program,
    file: ts.SourceFile,
  ): Unchecked | undefined {
    // 8000 to 8999 only say that a .js file uses TypeScript syntax.
    const error = program
      .getSyntacticDiagnostics(file)
      .find((d) => d.code < 8000 || d.code > 8999);
    if (!error) return undefined;
    const { line, character } = file.getLineAndCharacterOfPosition(error.start);
    const why = ts
      .flattenDiagnosticMessageText(error.messageText, " ")
      .replace(/\.\s*$/, "");
    return {
      file: this.relative(file.fileName),
      line: line + 1,
      column: character + 1,
      message: `Syntax error (${why}), so problems in this file may be missed. Fix it, or add the file to \`ignore\``,
    };
  }

  relative(file: string) {
    return posix(path.relative(this.cwd, file));
  }

  isOwn(node: ts.Node) {
    return this.#own.has(node.getSourceFile().fileName);
  }

  typeOf(node: ts.Node) {
    return this.#checker.getTypeAtLocation(node);
  }

  typeName(type: ts.Type) {
    return this.#checker.typeToString(type);
  }

  /** The declarations a name points to, following imports. */
  declarationsOf(node: ts.Node | undefined): ts.Declaration[] {
    const target =
      node && (ts.isTypeReferenceNode(node) ? node.typeName : node);
    let symbol = target && this.#checker.getSymbolAtLocation(target);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias)
      symbol = this.#checker.getAliasedSymbol(symbol);
    return symbol?.declarations ?? [];
  }

  /** The package an identifier was imported or required from. */
  packageOf(identifier: ts.Identifier): string | undefined {
    for (const d of this.#checker.getSymbolAtLocation(identifier)
      ?.declarations ?? []) {
      const target =
        ts.findAncestor(d, ts.isImportDeclaration)?.moduleSpecifier ??
        requiredModule(d);
      if (target && ts.isStringLiteralLike(target)) return target.text;
    }
    return undefined;
  }

  /** The package a name stands for as a whole: `import name from "x"` or `import * as name from "x"`. */
  wholePackageOf(identifier: ts.Identifier): string | undefined {
    const isWhole = this.#checker
      .getSymbolAtLocation(identifier)
      ?.declarations?.some(
        (d) => ts.isImportClause(d) || ts.isNamespaceImport(d),
      );
    return isWhole ? this.packageOf(identifier) : undefined;
  }

  classOf(node: ts.Node | undefined): ts.ClassDeclaration | undefined {
    return this.declarationsOf(node).find(ts.isClassDeclaration);
  }

  /** The type a name was declared with, before any `if` narrowed it. */
  declaredTypeOf(node: ts.Node): ts.Type {
    const symbol = this.#checker.getSymbolAtLocation(
      ts.isPropertyAccessExpression(node) ? node.name : node,
    );
    return symbol?.valueDeclaration
      ? this.#checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration)
      : this.typeOf(node);
  }

  /** False only when a value is known to come from a library, such as a Map. */
  mayBeOwn(node: ts.Node): boolean {
    const declarations = this.typeOf(node).getSymbol()?.declarations;
    return !declarations?.length || declarations.some((d) => this.isOwn(d));
  }

  /** True for an object of the project's own class, where `x.add()` calls that class's method. */
  isOwnObject(node: ts.Node): boolean {
    const declarations = this.typeOf(node).getSymbol()?.declarations ?? [];
    return declarations.some((d) => ts.isClassLike(d) && this.isOwn(d));
  }

  /** Every class in the project. */
  get classes(): readonly ts.ClassDeclaration[] {
    if (!this.#classes) {
      this.#classes = [];
      for (const file of this.files)
        walk(file, (n) => {
          if (ts.isClassDeclaration(n)) this.#classes!.push(n);
        });
    }
    return this.#classes;
  }

  /** The project's own interfaces and classes that a class implements or extends directly. */
  contractsOf(
    node: ts.ClassDeclaration,
  ): (ts.InterfaceDeclaration | ts.ClassDeclaration)[] {
    return (node.heritageClauses ?? [])
      .flatMap((h) => [...h.types])
      .flatMap((t) => this.declarationsOf(t.expression))
      .filter(
        (d): d is ts.InterfaceDeclaration | ts.ClassDeclaration =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          this.isOwn(d),
      );
  }

  /** Other classes with the same contract, which declares `member`. */
  siblingsOf(node: ts.ClassDeclaration, member: string): ts.ClassDeclaration[] {
    const contracts = this.contractsOf(node).filter((d) =>
      d.members.some((m) => m.name?.getText() === member),
    );
    return contracts.length
      ? this.classes.filter(
          (c) =>
            c !== node &&
            this.contractsOf(c).some((d) => contracts.includes(d)),
        )
      : [];
  }

  /** True for a type you can call methods on, as opposed to plain data. */
  hasBehaviour(node: ts.Node | undefined): boolean {
    return this.declarationsOf(node).some(
      (d) =>
        ts.isClassDeclaration(d) ||
        (ts.isInterfaceDeclaration(d) && d.members.some(isMethodMember)),
    );
  }

  /** Every module a file loads through import, export-from, require() or import(), as { node, specifier }. */
  importsOf(file: ts.SourceFile): { node: ts.Node; specifier: string }[] {
    const found: { node: ts.Node; specifier: string }[] = [];
    walk(file, (n) => {
      const isLoad =
        ts.isCallExpression(n) &&
        (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
          n.expression.getText() === "require");
      const target =
        ts.isImportDeclaration(n) || ts.isExportDeclaration(n)
          ? n.moduleSpecifier
          : isLoad
            ? n.arguments[0]
            : undefined;
      if (target && ts.isStringLiteralLike(target))
        found.push({ node: n, specifier: target.text });
    });
    return found;
  }

  /** The project files that a file imports directly, as far as they fit in `maxChars`. */
  neighboursOf(file: ts.SourceFile, maxChars = 40_000): ts.SourceFile[] {
    const imported = new Set(
      this.importsOf(file).map((i) =>
        this.resolveImport(i.specifier, file.fileName),
      ),
    );
    let left = maxChars;
    return this.files.filter(
      (f) =>
        f !== file &&
        imported.has(this.relative(f.fileName)) &&
        (left -= f.text.length) >= 0,
    );
  }

  /** The file an import specifier resolves to, relative to the project, if any. */
  resolveImport(specifier: string, fromFile: string): string | undefined {
    const found = ts.resolveModuleName(
      specifier,
      fromFile,
      this.#options,
      ts.sys,
    ).resolvedModule;
    return found && !found.isExternalLibraryImport
      ? this.relative(found.resolvedFileName)
      : undefined;
  }
}

/** The 'x' in `const { a } = require('x')` or `const a = require('x').b`. */
function requiredModule(declaration: ts.Node): ts.Expression | undefined {
  let value = ts.findAncestor(
    declaration,
    ts.isVariableDeclaration,
  )?.initializer;
  while (value && ts.isPropertyAccessExpression(value))
    value = value.expression;
  return value &&
    ts.isCallExpression(value) &&
    value.expression.getText() === "require"
    ? value.arguments[0]
    : undefined;
}

function posix(file: string): string {
  return file.split(path.sep).join("/");
}

function findSources(target: string): string[] {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) throw new Error(`No such file or folder: ${target}`);
  if (stat.isFile()) return [target];
  return fs.readdirSync(target, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(target, entry.name);
    if (entry.isDirectory())
      return SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".")
        ? []
        : findSources(full);
    return entry.isFile() && SOURCE.test(entry.name) ? [full] : [];
  });
}

function readCompilerOptions(cwd: string): ts.CompilerOptions {
  const always = {
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    checkJs: false,
    incremental: false,
    composite: false,
  };
  const exists = (f: string) => ts.sys.fileExists(f);
  const file =
    ts.findConfigFile(cwd, exists) ??
    ts.findConfigFile(cwd, exists, "jsconfig.json");
  if (!file) {
    return {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      ...always,
    };
  }
  // Vite keeps the real options in tsconfig.app.json, behind a tsconfig.json that only has references.
  const app = path.join(path.dirname(file), "tsconfig.app.json");
  const { references, compilerOptions } = readJson(file);
  const source = references && !compilerOptions && exists(app) ? app : file;
  const { options } = ts.parseJsonConfigFileContent(
    readJson(source),
    ts.sys,
    path.dirname(source),
    undefined,
    source,
  );
  return { ...options, ...always };
}

function readJson(file: string) {
  const { config, error } = ts.readConfigFile(file, (f) =>
    ts.sys.readFile(f),
  ) as {
    config: { references?: unknown; compilerOptions?: unknown };
    error?: ts.Diagnostic;
  };
  if (error)
    throw new Error(
      `Cannot read ${file}: ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`,
    );
  return config;
}
