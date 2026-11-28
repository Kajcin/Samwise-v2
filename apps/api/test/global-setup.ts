import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { migrate } from '../src/db/migrate.js';
import { createTestDb } from './db.js';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

/**
 * Runs once before the API tests: empties the test database and applies every migration,
 * so tests always see the current schema, even while a migration is still being edited.
 */
export default async function setup() {
  const db = createTestDb();
  try {
    const { rows } = await sql<{ name: string }>`select current_database() as name`.execute(db);
    const name = rows[0]?.name ?? '';
    // Safety net: never wipe a database that isn't a test database.
    if (!name.endsWith('_test')) {
      throw new Error(`Refusing to reset "${name}": tests only run on a database named *_test.`);
    }
    await sql`drop schema public cascade`.execute(db);
    await sql`create schema public`.execute(db);
    await migrate(db, { dir: migrationsDir });
  } finally {
    await db.destroy();
  }
}
