import { createDb } from '../src/db/index.js';

/** The test database (created by docker/postgres/init); never the development database. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://samwise:samwise@127.0.0.1:55432/samwise_test';

export function createTestDb() {
  return createDb(TEST_DATABASE_URL);
}
