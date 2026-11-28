import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import { createTestDb } from './db.js';

describe('migrate', () => {
  const db = createTestDb();
  const suffix = `t${Date.now()}`;
  const table = `migrations_${suffix}`;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'samwise-migrate-'));
    await writeFile(path.join(dir, '0001_a.sql'), `create table a_${suffix} (id int);`);
    await writeFile(path.join(dir, '0002_b.sql'), `insert into a_${suffix} values (1);`);
  });

  afterAll(async () => {
    await sql.raw(`drop table if exists a_${suffix}, b_${suffix}, ${table}`).execute(db);
    await rm(dir, { recursive: true, force: true });
    await db.destroy();
  });

  it('applies pending migrations in order, then nothing on a second run', async () => {
    expect(await migrate(db, { dir, table })).toEqual(['0001_a.sql', '0002_b.sql']);
    expect(await migrate(db, { dir, table })).toEqual([]);
  });

  it('rolls back a failing migration completely and stops', async () => {
    await writeFile(
      path.join(dir, '0003_bad.sql'),
      `create table b_${suffix} (id int); select * from no_such_table;`,
    );
    await expect(migrate(db, { dir, table })).rejects.toThrow(/no_such_table/);
    const found = await sql<{
      t: string | null;
    }>`select to_regclass(${`b_${suffix}`}) as t`.execute(db);
    expect(found.rows[0]?.t).toBeNull();
    await rm(path.join(dir, '0003_bad.sql'));
  });
});
