import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { isMethodMember, walk } from "./ast.ts";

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
const SOURCE = /(?<!\.d|\.spec|\.test|\.min|\.config)\.[cm]?[jt]sx?$/;

// A library's file copied into the project follows that library's design.
const COPIED = /@license[\s\S]*Copyright (Google|Meta|Facebook|Microsoft)/;

/** The files being linted, and the type information behind them. */
export class Project {
  readonly cwd: string;
  readonly files: ts.SourceFile[];
  readonly #options: ts.CompilerOptions;
  readonly #checker: ts.TypeChecker;
  readonly #own: Set<string>;
  #classes?: ts.ClassDeclaration[];

  constructor({
    cwd,
    paths,
    ignore,
  }: {
    cwd: string;
    paths: string[];
    ignore: string[];
  }) {
    this.cwd = cwd;
    this.#options = readCompilerOptions(cwd);
    const ignored = ignore.map((p) => path.resolve(cwd, p));
    const isIgnored = (file: string) =>
      ignored.some((i) => file === i || file.startsWith(i + path.sep));
    const names = [
      ...new Set(paths.flatMap((p) => findSources(path.resolve(cwd, p)))),
    ].filter((f) => !isIgnored(f));
    this.#own = new Set(names.map(posix));
    const program = ts.createProgram(names, this.#options);
    this.#checker = program.getTypeChecker();
    this.files = program
      .getSourceFiles()
      .filter(
        (f) => this.#own.has(f.fileName) && !COPIED.test(f.text.slice(0, 600)),
      );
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
