import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';

export interface MigrateOptions {
  /** Folder with the migrations: `NNNN_name.sql`, applied in file-name order. */
  dir: string;
  /** Table that records applied migrations. */
  table?: string;
  log?: (message: string) => void;
}

/**
 * Applies the .sql migrations that haven't run yet, each in its own transaction.
 * An advisory lock keeps two processes (e.g. two API instances starting) from migrating at once.
 * Returns the names of the migrations applied.
 */
export async function migrate(db: Kysely<any>, options: MigrateOptions): Promise<string[]> {
  const table = options.table ?? 'schema_migrations';
  const log = options.log ?? (() => {});
  const files = (await readdir(options.dir)).filter((f) => f.endsWith('.sql')).sort();

  return db.connection().execute(async (conn) => {
    await sql`select pg_advisory_lock(hashtext(${table}))`.execute(conn);
    try {
      await sql`
        create table if not exists ${sql.table(table)} (
          name text primary key,
          applied_at timestamptz not null default now()
        )`.execute(conn);
      const done = await sql<{ name: string }>`select name from ${sql.table(table)}`.execute(conn);
      const applied = new Set(done.rows.map((r) => r.name));

      const ran: string[] = [];
      for (const file of files) {
        if (applied.has(file)) continue;
        const body = await readFile(path.join(options.dir, file), 'utf8');
        await conn.transaction().execute(async (trx) => {
          await sql.raw(body).execute(trx);
          await sql`insert into ${sql.table(table)} (name) values (${file})`.execute(trx);
        });
        log(`applied ${file}`);
        ran.push(file);
      }
      return ran;
    } finally {
      await sql`select pg_advisory_unlock(hashtext(${table}))`.execute(conn);
    }
  });
}
