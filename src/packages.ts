import ts from "typescript";
import type { Project } from "./project.ts";

// Prisma 7 generates its client into the project, for example @/generated/prisma/client.
export const DATABASES =
  /^(@prisma\/(client|adapter-[\w-]+)|.*\/generated\/prisma(\/client)?(\.[jt]s)?$|pg|mysql2?|mongodb|mongoose|knex|sequelize|typeorm|drizzle-orm|better-sqlite3|ioredis|redis)(\/|$)/;

/** What a package lets code talk to. */
const KINDS: [string, RegExp][] = [
  ["a database", DATABASES],
  ["files", /^(node:)?fs(\/promises)?$|^fs-extra$/],
  ["e-mail", /^(nodemailer|@sendgrid\/mail|resend|postmark|mailgun\.js)$/],
  [
    "messages",
    /^(twilio|firebase-admin(\/messaging)?|web-push|@slack\/web-api)$/,
  ],
  ["payments", /^(stripe|razorpay|braintree)$/],
  ["HTTP", /^(axios|got|node-fetch|undici|(node:)?https?)$/],
];

const kindOf = (specifier: string) =>
  KINDS.find(([, pattern]) => pattern.test(specifier))?.[0];

/** The outside systems some code talks to directly. Being given a connection isn't the same, so types don't count. */
export function outsideSystems(node: ts.Node, project: Project): Set<string> {
  const kinds = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if (ts.isIdentifier(n)) {
      const isFetch =
        n.text === "fetch" &&
        ts.isCallExpression(n.parent) &&
        n.parent.expression === n;
      const kind = isFetch ? "HTTP" : kindOf(project.packageOf(n) ?? "");
      if (kind) kinds.add(kind);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return kinds;
}
