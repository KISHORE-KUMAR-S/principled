import ts from 'typescript';
import { walk } from '../ast.ts';
import { DATABASES } from '../packages.ts';
import { isRoute } from '../routes.ts';
import { defineRule } from '../types.ts';

export const noHttpInComponent = defineRule({
  id: "abstraction/no-http-in-component",
  description:
    "UI components do not send HTTP requests themselves (async Server Components may)",
  severity: "error",
  options: { clients: ["fetch", "axios", "ky"] },
  create: ({ options, project, report }) => ({
    class(c) {
      if (c.isView && c.dependencies.includes("HttpClient"))
        report(
          c.node.name ?? c.node,
          c.name,
          `${c.name} uses HttpClient directly. Move the request into a service`,
        );
    },
    function(f) {
      if (!f.isComponent || f.isAsync) return;
      walk(f.node, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = ts.isPropertyAccessExpression(n.expression)
          ? n.expression.expression
          : n.expression;
        if (!ts.isIdentifier(callee) || !options.clients.includes(callee.text))
          return;
        if (project.declarationsOf(callee).some((d) => project.isOwn(d)))
          return; // the project's own wrapper
        report(
          n,
          f.name,
          `${f.name} calls ${callee.text} directly. Move the request into a hook or an API module`,
        );
      });
    },
  }),
});

export const noDbInRoute = defineRule({
  id: "abstraction/no-db-in-route",
  description:
    "HTTP routes (Next.js, Express, Fastify, Koa, NestJS) go through a service, not the database",
  severity: "error",
  options: {},
  create({ project, report }) {
    const usesDatabase = (file: ts.SourceFile) =>
      project.importsOf(file).some((i) => DATABASES.test(i.specifier));

    /** A connection such as `export const db = new Pool()`, but not a repository built around one. */
    const isConnection = (d: ts.Declaration) => {
      if (
        !ts.isVariableDeclaration(d) ||
        !d.initializer ||
        !project.isOwn(d) ||
        !usesDatabase(d.getSourceFile())
      )
        return false;
      if (
        ts.isObjectLiteralExpression(d.initializer) ||
        ts.isFunctionLike(d.initializer)
      )
        return false;
      let fromPackage = false;
      for (const part of [d.type, d.initializer]) {
        if (part)
          walk(part, (n) => {
            if (
              ts.isIdentifier(n) &&
              DATABASES.test(project.packageOf(n) ?? "")
            )
              fromPackage = true;
          });
      }
      return fromPackage;
    };

    return {
      file(file) {
        if (!isRoute(file, project)) return;
        for (const { node, specifier } of project.importsOf(file)) {
          if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly)
            continue;
          const names: ts.Identifier[] = [];
          if (ts.isImportDeclaration(node)) {
            walk(node, (n) => {
              if (ts.isImportSpecifier(n) || ts.isImportClause(n))
                if (n.name) names.push(n.name);
            });
          }
          if (
            DATABASES.test(specifier) ||
            names.some((n) => project.declarationsOf(n).some(isConnection))
          ) {
            report(
              node,
              specifier,
              `This route uses the database directly (${specifier}). Move the query into a service or repository`,
            );
          }
        }
      },
    };
  },
});
