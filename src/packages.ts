import ts from "typescript";
import type { Project } from "./project.ts";

// Prisma 7 generates its client into the project, for example @/generated/prisma/client.
export const DATABASES =
  /^(@prisma\/(client|adapter-[\w-]+)|.*\/generated\/prisma(\/client)?(\.[jt]s)?$|pg|mysql2?|mongodb|mongoose|knex|sequelize|typeorm|drizzle-orm|better-sqlite3|sqlite3|node:sqlite|postgres|kysely|@vercel\/postgres|@neondatabase\/serverless|ioredis|redis)(\/|$)/;

/** Prisma's client package also exports the enums and record types of the schema. */
export const PRISMA_CLIENT =
  /^@prisma\/client(\/|$)|\/generated\/prisma(\/client)?(\.[jt]s)?$/;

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
        n.parent.expression === n &&
        // A parameter with that name was passed in.
        !project
          .declarationsOf(n)
          .some((d) => ts.isParameter(d) || ts.isBindingElement(d));
      const kind = isFetch ? "HTTP" : kindOf(project.packageOf(n) ?? "");
      if (kind) kinds.add(kind);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return kinds;
}

/** Named after the technology behind it, such as SmtpMailer or PostgresOrderRepository. */
const TECHNOLOGY =
  /^(MySql|MySQL|Postgres|Pg|Sqlite|SQLite|Mongo|Redis|Dynamo|S3|Aws|Azure|Gcs|Gcp|Firebase|Firestore|Smtp|SendGrid|Sendgrid|Mailgun|Twilio|Stripe|Paypal|PayPal|Kafka|Rabbit|Sqs|Sns|CloudFront|Cloudinary|Elastic|Algolia|Slack|Winston|Axios)[A-Za-z]*[a-z]/;
const TECHNOLOGY_AND_ROLE =
  /^(File|FileSystem|Fs|Local|LocalStorage|Http|Rest|Grpc|Sql|Json|Csv|Console|Disk)[A-Z]\w*(Repository|Store|Storage|Client|Gateway|Logger|Mailer|Sender|Notifier|Cache|Queue|Archive|Writer)$/;

export const isTechnology = (className: string) =>
  TECHNOLOGY.test(className) || TECHNOLOGY_AND_ROLE.test(className);

/** A folder for code that talks to the outside world. */
export const isInfrastructure = (path: string) =>
  /(^|\/)(infrastructure|infra|persistence|adapters?|external|integrations?|vendors?|drivers)\//.test(
    path,
  );

/** Packages whose types shouldn't shape the project's own contracts. */
export const isVendor = (specifier: string) =>
  kindOf(specifier) !== undefined ||
  /^(twilio|stripe|firebase(-admin)?|aws-sdk|@aws-sdk|@google-cloud|@azure|@elastic|kafkajs|amqplib|bullmq|algoliasearch|@octokit)(\/|$)/.test(
    specifier,
  );
