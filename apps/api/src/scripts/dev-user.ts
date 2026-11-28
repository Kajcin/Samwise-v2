// Creates (or resets the password of) a local account for the development password login.
// Refuses any database that isn't on this machine.
//
// Usage: pnpm dev:user                          -> dev@samwise.local / samwise-dev
//        pnpm dev:user me@example.com s3cret
import { sql } from 'kysely';
import { hashPassword } from '../auth/passwords.js';
import { loadConfig } from '../config.js';
import { createDb } from '../db/index.js';

const [email = 'dev@samwise.local', password = 'samwise-dev'] = process.argv.slice(2);

const config = loadConfig();
const host = new URL(config.DATABASE_URL).hostname;
if (host !== '127.0.0.1' && host !== 'localhost') {
  console.error(`Refusing to create a dev user on ${host}: local databases only.`);
  process.exit(1);
}

const db = createDb(config.DATABASE_URL);
try {
  const passwordHash = await hashPassword(password);
  const existing = await db
    .updateTable('users')
    .set({ password_hash: passwordHash })
    .where(sql<string>`lower(email)`, '=', email.toLowerCase())
    .returning('id')
    .executeTakeFirst();
  if (existing) {
    console.log(`Local user ${email} already existed; password reset to: ${password}`);
  } else {
    await db.insertInto('users').values({ email, password_hash: passwordHash }).execute();
    console.log(`Created local user ${email} (password: ${password}).`);
  }
  if (!config.PASSWORD_LOGIN) console.log('Note: PASSWORD_LOGIN is off, so this login is unused.');
} finally {
  await db.destroy();
}
