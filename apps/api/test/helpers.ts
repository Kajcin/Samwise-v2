import { buildApp, type AppDeps } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { loadConfig, type Config } from '../src/config.js';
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

export function buildTestApp(deps: Partial<AppDeps> & { db: Db }) {
  return buildApp({ config: testConfig(), ...deps });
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
  await db.deleteFrom('plants_catalog').where('user_id', 'is not', null).execute();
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

/** The value of a Set-Cookie from an `inject()` response. */
export function cookieFrom(
  res: { cookies: { name: string; value: string; [key: string]: unknown }[] },
  name: string,
) {
  return res.cookies.find((c) => c.name === name);
}
