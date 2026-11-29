// Copies everything from the old Supabase database into an empty Samwise database, keeping
// every id: accounts (with their passwords' bcrypt hashes, and a Google identity if they
// had one), the users' plants and care rules, beds, plantings, tasks with their calendar
// event ids, photos (uploaded files too), language preferences, the plant lookup cache and,
// on request, the Google Calendar connection.
//
// The source is only ever read: one read-only transaction, so it's also one consistent
// snapshot. The target is written in one transaction: all or nothing.
import type pg from 'pg';
import '../db/index.js'; // `date` columns as 'YYYY-MM-DD' strings
import type { PhotoStorage } from '../photos/storage.js';

type Queryable = Pick<pg.ClientBase, 'query'>;
type Row = Record<string, unknown>;

/** The user data tables, parents before children. */
export const IMPORTED_TABLES = [
  'plants_catalog',
  'care_rules',
  'beds',
  'plantings',
  'tasks',
  'task_plantings',
  'plant_photos',
  'user_preferences',
  'calendar_credentials',
  'plant_lookup_cache',
] as const;
type Table = (typeof IMPORTED_TABLES)[number];

export interface ImportOptions {
  /** The source's schemas: Supabase's `public` and `auth` (tests use copies). */
  publicSchema?: string;
  authSchema?: string;
  /** New emails for accounts, old → new, e.g. so the owner's Google sign-in claims an account. */
  renames?: Record<string, string>;
  /**
   * Also copy the Google Calendar connection (its refresh token): the new app then syncs to
   * the same calendar. Only at the cutover, or both apps would change the same calendar.
   */
  withCalendar?: boolean;
  /** Where uploaded photo files come from and go to; required if the source has uploads. */
  photos?: { download(storagePath: string): Promise<Buffer>; storage: PhotoStorage } | null;
}

export interface TableReport {
  table: string;
  /** Rows in the source. */
  source: number;
  /** Rows copied. */
  copied: number;
  /** Rows deliberately left out (built-in plants already in the new database, …). */
  skipped: number;
  note?: string;
}

export interface ImportReport {
  tables: TableReport[];
  /** Uploaded photo files copied. */
  files: number;
}

export class ImportError extends Error {
  override name = 'ImportError';
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function columns(db: Queryable, schema: string, table: string) {
  const { rows } = await db.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type from information_schema.columns
      where table_schema = $1 and table_name = $2 order by ordinal_position`,
    [schema, table],
  );
  return rows;
}

async function insertRows(target: Queryable, table: string, rows: Row[]): Promise<number> {
  if (rows.length === 0) return 0;
  const targetColumns = await columns(target, 'public', table);
  const jsonColumns = new Set(
    targetColumns
      .filter((c) => c.data_type === 'jsonb' || c.data_type === 'json')
      .map((c) => c.column_name),
  );
  const names = targetColumns.map((c) => c.column_name).filter((name) => name in rows[0]!);
  let copied = 0;
  for (const row of rows) {
    const values = names.map((name) =>
      jsonColumns.has(name) && row[name] !== null ? JSON.stringify(row[name]) : row[name],
    );
    const result = await target.query(
      `insert into public.${ident(table)} (${names.map(ident).join(', ')})
       values (${names.map((_, i) => `$${i + 1}`).join(', ')})
       on conflict do nothing`,
      values,
    );
    copied += result.rowCount ?? 0;
  }
  return copied;
}

/** A value as text, so rows read from two databases compare equal when their data is. */
function comparable(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

/**
 * Reads the copied rows back from the target and compares every column with the source,
 * so the import fails rather than lose or change anything.
 */
async function verifyCopy(target: Queryable, table: string, rows: Row[]): Promise<void> {
  if (rows.length === 0) return;
  const { rows: keyRows } = await target.query<{ column_name: string }>(
    `select a.attname as column_name
       from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = $1::regclass and i.indisprimary`,
    [`public.${ident(table)}`],
  );
  const keys = keyRows.map((r) => r.column_name).sort();
  if (keys.length === 0) throw new ImportError(`${table} has no primary key to check the copy by`);
  const keyOf = (row: Row) => keys.map((k) => comparable(row[k])).join('|');
  const { rows: copied } = await target.query<Row>(`select * from public.${ident(table)}`);
  const byKey = new Map(copied.map((row) => [keyOf(row), row]));
  for (const row of rows) {
    const found = byKey.get(keyOf(row));
    if (!found) throw new ImportError(`${table}: row ${keyOf(row)} is missing after the copy`);
    for (const [column, value] of Object.entries(row)) {
      if (comparable(found[column]) !== comparable(value)) {
        throw new ImportError(`${table}.${column} of row ${keyOf(row)} differs after the copy`);
      }
    }
  }
}

/** Every source column must have a place in the target, or data would be lost silently. */
async function checkColumns(source: Queryable, target: Queryable, schema: string) {
  const missing: string[] = [];
  for (const table of IMPORTED_TABLES) {
    const sourceColumns = await columns(source, schema, table);
    if (sourceColumns.length === 0) throw new ImportError(`the source has no table ${table}`);
    const targetNames = new Set((await columns(target, 'public', table)).map((c) => c.column_name));
    for (const c of sourceColumns) {
      if (!targetNames.has(c.column_name)) missing.push(`${table}.${c.column_name}`);
    }
  }
  if (missing.length) {
    throw new ImportError(`columns the new database has no place for: ${missing.join(', ')}`);
  }
}

/**
 * Copies the old database into `target`, which must have no accounts yet (a migrated,
 * empty database). Runs in a transaction on `target`; the caller commits or rolls back.
 */
export async function importFromSupabase(
  source: Queryable,
  target: Queryable,
  options: ImportOptions = {},
): Promise<ImportReport> {
  const pub = ident(options.publicSchema ?? 'public');
  const auth = ident(options.authSchema ?? 'auth');
  const renames = new Map(
    Object.entries(options.renames ?? {}).map(([from, to]) => [from.toLowerCase(), to.trim()]),
  );

  const { rows: existing } = await target.query<{ n: string }>('select count(*) as n from users');
  if (Number(existing[0]!.n) > 0) {
    throw new ImportError('the target database already has accounts; import into an empty one');
  }
  await checkColumns(source, target, options.publicSchema ?? 'public');

  const tables: TableReport[] = [];

  // --- Accounts ------------------------------------------------------------------------------
  const { rows: users } = await source.query<{
    id: string;
    email: string | null;
    encrypted_password: string | null;
    created_at: Date;
    google_sub: string | null;
  }>(
    `select u.id, u.email, u.encrypted_password, u.created_at,
            (select i.provider_id from ${auth}.identities i
              where i.user_id = u.id and i.provider = 'google' limit 1) as google_sub
       from ${auth}.users u order by u.created_at`,
  );
  const unknownRenames = [...renames.keys()].filter(
    (from) => !users.some((u) => u.email?.toLowerCase() === from),
  );
  if (unknownRenames.length) {
    throw new ImportError(`no account to rename: ${unknownRenames.join(', ')}`);
  }
  for (const u of users) {
    if (!u.email) throw new ImportError(`account ${u.id} has no email`);
    await target.query(
      `insert into users (id, email, google_sub, password_hash, created_at)
       values ($1, $2, $3, $4, $5)`,
      [
        u.id,
        renames.get(u.email.toLowerCase()) ?? u.email,
        u.google_sub,
        // Supabase stores bcrypt hashes, which the new login checks as they are.
        u.encrypted_password?.startsWith('$2') ? u.encrypted_password : null,
        u.created_at,
      ],
    );
  }
  tables.push({ table: 'users', source: users.length, copied: users.length, skipped: 0 });

  // --- User data -----------------------------------------------------------------------------
  const builtIn = new Set(
    (
      await target.query<{ id: string }>('select id from plants_catalog where user_id is null')
    ).rows.map((r) => r.id),
  );

  for (const table of IMPORTED_TABLES) {
    const { rows } = await source.query<Row>(`select * from ${pub}.${ident(table)}`);
    let wanted = rows;
    let note: string | undefined;
    if (table === 'plants_catalog' || table === 'care_rules') {
      // Built-in plants and their rules come with the new database (migration 0002).
      const isBuiltIn = (r: Row) =>
        table === 'plants_catalog' ? r.user_id === null : builtIn.has(r.plant_id as string);
      const missing = rows.filter(
        (r) => table === 'plants_catalog' && r.user_id === null && !builtIn.has(r.id as string),
      );
      if (missing.length) {
        throw new ImportError(
          `built-in plants missing in the new database: ${missing.map((r) => r.id).join(', ')}`,
        );
      }
      wanted = rows.filter((r) => !isBuiltIn(r));
      if (rows.length !== wanted.length) note = 'built-in ones are already in the new database';
    }
    if (table === 'calendar_credentials' && !options.withCalendar) {
      wanted = [];
      if (rows.length) note = 'left out: copy it at the cutover (--with-calendar)';
    }
    const copied = await insertRows(target, table, wanted);
    if (copied !== wanted.length) {
      throw new ImportError(`${table}: copied ${copied} of ${wanted.length} rows`);
    }
    await verifyCopy(target, table, wanted);
    tables.push({ table, source: rows.length, copied, skipped: rows.length - wanted.length, note });
  }

  // --- Uploaded photo files ------------------------------------------------------------------
  const { rows: uploads } = await source.query<{ storage_path: string }>(
    `select storage_path from ${pub}.plant_photos where storage_path is not null`,
  );
  if (uploads.length && !options.photos) {
    throw new ImportError(
      `${uploads.length} uploaded photos need their files: give the Supabase Storage key`,
    );
  }
  for (const { storage_path } of uploads) {
    const bytes = await options.photos!.download(storage_path);
    try {
      await options.photos!.storage.save(storage_path, bytes);
    } catch (err) {
      // Left by an earlier attempt of this import that didn't commit: same id, same file.
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }

  return { tables, files: uploads.length };
}

/** Downloads a file of the old app's private `plant-photos` bucket with the service key. */
export function supabaseStorageDownloader(supabaseUrl: string, serviceKey: string) {
  return async (storagePath: string): Promise<Buffer> => {
    const url = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/plant-photos/${storagePath
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
    });
    if (!response.ok) {
      throw new ImportError(`photo ${storagePath}: Supabase Storage answered ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  };
}
