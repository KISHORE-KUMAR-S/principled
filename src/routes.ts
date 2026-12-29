import ts from "typescript";
import { walk } from "./ast.ts";
import type { Project } from "./project.ts";

/** A file that handles HTTP requests: Next.js, Express, Fastify, Koa or NestJS. */
export function isRoute(file: ts.SourceFile, project: Project) {
  const name = project.relative(file.fileName);
  if (
    /(^|\/)app\/(.*\/)?route\.[jt]sx?$/.test(name) ||
    /(^|\/)pages\/api\//.test(name)
  )
    return true;
  let found = false;
  walk(file, (n) => {
    if (
      ts.isDecorator(n) &&
      ts.isCallExpression(n.expression) &&
      n.expression.expression.getText() === "Controller"
    )
      found = true;
    // app.get('/users', …): a path, then at least one handler
    if (
      !ts.isCallExpression(n) ||
      !ts.isPropertyAccessExpression(n.expression) ||
      n.arguments.length < 2
    )
      return;
    const isPath =
      ts.isStringLiteralLike(n.arguments[0]) &&
      n.arguments[0].text.startsWith("/");
    const isVerb = /^(get|post|put|patch|delete)$/.test(n.expression.name.text);
    const isServer = /^(app|router|server|fastify|\w+Router)$/.test(
      n.expression.expression.getText(),
    );
    // An HTTP client is often named `api` too, but it isn't given a handler.
    const isApi =
      n.expression.expression.getText() === "api" &&
      ts.isFunctionLike(n.arguments.at(-1));
    if (isPath && isVerb && (isServer || isApi)) found = true;
  });
  return found;
}
