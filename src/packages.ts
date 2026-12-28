// Prisma 7 generates its client into the project, for example @/generated/prisma/client.
export const DATABASES = /^(@prisma\/(client|adapter-[\w-]+)|.*\/generated\/prisma(\/client)?(\.[jt]s)?$|pg|mysql2?|mongodb|mongoose|knex|sequelize|typeorm|drizzle-orm|better-sqlite3|ioredis|redis)(\/|$)/;

/** What a package lets code talk to. */
const KINDS: [string, RegExp][] = [
  ['a database', DATABASES],
  ['files', /^(node:)?fs(\/promises)?$|^fs-extra$/],
  ['e-mail', /^(nodemailer|@sendgrid\/mail|resend|postmark|mailgun\.js)$/],
  ['messages', /^(twilio|firebase-admin(\/messaging)?|web-push|@slack\/web-api)$/],
  ['payments', /^(stripe|razorpay|braintree)$/],
  ['HTTP', /^(axios|got|node-fetch|undici|(node:)?https?)$/],
];

export const kindOf = (specifier: string) => KINDS.find(([, pattern]) => pattern.test(specifier))?.[0];
