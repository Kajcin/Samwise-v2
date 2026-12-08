import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp, type AppDeps } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { createSession, SESSION_COOKIE } from '../src/auth/sessions.js';
import { loadConfig, type Config } from '../src/config.js';
import { diskPhotoStorage } from '../src/photos/storage.js';
import type { Db } from '../src/db/index.js';
import { TEST_DATABASE_URL } from './db.js';

export const APP_ORIGIN = 'http://localhost:5173';

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    APP_ORIGIN,
    SESSION_SECRET: 'test-session-secret-that-is-long-enough',
    PASSWORD_LOGIN: 'true',
    ...env,
  });
}

/** A photo folder of its own under the system's temp folder, so tests never touch real photos. */
export function tempPhotoDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'samwise-photos-'));
}

export function buildTestApp(deps: Partial<AppDeps> & { db: Db }) {
  return buildApp({ config: testConfig(), photos: diskPhotoStorage(tempPhotoDir()), ...deps });
}

/**
 * Deletes every user and everything they own, keeping the built-in plant catalog.
 * Order matters: the foreign keys from user data to users don't all cascade.
 */
export async function resetUserData(db: Db) {
  await db.deleteFrom('task_plantings').execute();
  await db.deleteFrom('tasks').execute();
  await db.deleteFrom('plantings').execute();
  await db.deleteFrom('beds').execute();
  await db.deleteFrom('plant_photos').execute();
  await db.deleteFrom('plant_cultivars').execute();
  await db.deleteFrom('plants_catalog').where('user_id', 'is not', null).execute();
  await db.deleteFrom('calendar_outbox').execute();
  await db.deleteFrom('calendar_credentials').execute();
  await db.deleteFrom('user_preferences').execute();
  await db.deleteFrom('sessions').execute();
  await db.deleteFrom('users').execute();
}

export async function createUser(
  db: Db,
  values: { email: string; password?: string; google_sub?: string },
) {
  return db
    .insertInto('users')
    .values({
      email: values.email,
      google_sub: values.google_sub ?? null,
      password_hash: values.password ? await hashPassword(values.password) : null,
    })
    .returning(['id', 'email'])
    .executeTakeFirstOrThrow();
}

/**
 * A user with a session: pass `cookies` to `inject()` to act as them. `now` must match the
 * test app's clock, or the session may count as expired.
 */
export async function signedInUser(db: Db, email: string, now = new Date()) {
  const user = await createUser(db, { email });
  const { token } = await createSession(db, user.id, now);
  return { ...user, cookies: { [SESSION_COOKIE]: token } };
}

/** The value of a Set-Cookie from an `inject()` response. */
export function cookieFrom(
  res: { cookies: { name: string; value: string; [key: string]: unknown }[] },
  name: string,
) {
  return res.cookies.find((c) => c.name === name);
}
