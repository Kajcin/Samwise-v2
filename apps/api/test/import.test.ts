// The import from the old Supabase database. The "old database" here is a pair of schemas
// in the test database shaped like Supabase's (old_public, old_auth); each test runs in a
// transaction that is rolled back.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  importFromSupabase,
  ImportError,
  IMPORTED_TABLES,
  supabaseStorageDownloader,
  type ImportOptions,
} from '../src/import/supabase.js';
import { diskPhotoStorage } from '../src/photos/storage.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';
import { resetUserData } from './helpers.js';

const client = new pg.Client({ connectionString: TEST_DATABASE_URL });

const DEV = '11111111-1111-4111-8111-111111111111';
const PREVIEW = '22222222-2222-4222-8222-222222222222';
const TOMATO = 'a0000000-0000-0000-0000-000000000001'; // built in
const SAGE = '33333333-3333-4333-8333-333333333333';
const BED = '44444444-4444-4444-8444-444444444444';
const PLANTING = '55555555-5555-4555-8555-555555555555';
const TASK = '66666666-6666-4666-8666-666666666666';
const RULE = '77777777-7777-4777-8777-777777777777';
const PHOTO = '88888888-8888-4888-8888-888888888888';
const UPLOAD_PATH = `${DEV}/${SAGE}/${PHOTO}.jpg`;
const HASH = '$2a$10$abcdefghijklmnopqrstuuMUfQ6ZQnQ7e7m1LgyYqtLqg0Yx2l0Xa';

async function buildOldDatabase() {
  await client.query('drop schema if exists old_public cascade');
  await client.query('drop schema if exists old_auth cascade');
  await client.query('create schema old_public');
  await client.query('create schema old_auth');
  await client.query(`create table old_auth.users (
    id uuid primary key, email text, encrypted_password text, created_at timestamptz not null)`);
  await client.query(`create table old_auth.identities (
    user_id uuid not null, provider text not null, provider_id text not null)`);
  for (const table of IMPORTED_TABLES) {
    await client.query(
      `create table old_public.${table} (like public.${table} including defaults)`,
    );
  }
  await client.query(
    `insert into old_auth.users values
       ($1, 'dev@samwise.local', $3, '2026-05-01T10:00:00Z'),
       ($2, 'Preview@Samwise.local', '', '2026-05-02T10:00:00Z')`,
    [DEV, PREVIEW, HASH],
  );
  await client.query(
    `insert into old_auth.identities values ($1, 'email', $3), ($2, 'google', '1098765')`,
    [DEV, PREVIEW, DEV],
  );
  // A built-in plant (as in the new database) and one of the user's own, with rules.
  await client.query(
    `insert into old_public.plants_catalog select * from public.plants_catalog where id = $1`,
    [TOMATO],
  );
  await client.query(
    `insert into old_public.plants_catalog (id, user_id, name, sun_requirements, uses, flowering_months, harvest_months, life_cycle)
     values ($1, $2, 'Šalvěj', 'full_sun', '{herb,ornamental}', '{5,6,7}', '{}', 'perennial')`,
    [SAGE, DEV],
  );
  await client.query(
    `insert into old_public.care_rules select * from public.care_rules where plant_id = $1`,
    [TOMATO],
  );
  await client.query(
    `insert into old_public.care_rules (id, plant_id, task_type, timing_type, recurrence_days, months, notes)
     values ($1, $2, 'cut_back', 'recurring', 30, '{4,5}', 'Lehce')`,
    [RULE, SAGE],
  );
  await client.query(
    `insert into old_public.beds (id, user_id, name, rows, cols, gaps)
     values ($1, $2, 'bylinková spirála', 2, 3, '[[1, 2]]')`,
    [BED, DEV],
  );
  await client.query(
    `insert into old_public.plantings (id, user_id, bed_id, cell_row, cell_col, plant_id, planted_date, status)
     values ($1, $2, $3, 0, 1, $4, '2026-04-10', 'active')`,
    [PLANTING, DEV, BED, SAGE],
  );
  await client.query(
    `insert into old_public.tasks (id, user_id, plant_id, task_type, due_date, completed_at, google_calendar_event_id)
     values ($1, $2, $3, 'cut_back', '2026-05-10', '2026-05-11T08:30:00Z', 'evt-1')`,
    [TASK, DEV, SAGE],
  );
  await client.query(`insert into old_public.task_plantings values ($1, $2)`, [TASK, PLANTING]);
  await client.query(
    `insert into old_public.plant_photos (id, user_id, plant_id, kind, url, attribution, is_main)
     values ('99999999-9999-4999-8999-999999999999', $1, $2, 'wikimedia', 'https://upload.wikimedia.org/s.jpg',
             '{"author": "Jane", "license": "CC BY-SA 4.0", "licenseUrl": null, "sourceUrl": "https://commons.wikimedia.org/x"}', true)`,
    [DEV, SAGE],
  );
  await client.query(`insert into old_public.user_preferences values ($1, 'cs'), ($2, 'en')`, [
    DEV,
    PREVIEW,
  ]);
  await client.query(
    `insert into old_public.calendar_credentials (user_id, refresh_token, calendar_id) values ($1, 'r-1', 'cal-1')`,
    [DEV],
  );
  await client.query(
    `insert into old_public.plant_lookup_cache (key, candidates, created_at) values ('v3:cs:salvej', '[]', now())`,
  );
}

const options = (more: ImportOptions = {}): ImportOptions => ({
  publicSchema: 'old_public',
  authSchema: 'old_auth',
  ...more,
});
const run = (more?: ImportOptions) => importFromSupabase(client, client, options(more));
const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows;

beforeAll(async () => {
  // Other test files leave their users behind: the target must start empty.
  const db = createTestDb();
  await resetUserData(db);
  await db.destroy();
  await client.connect();
  await buildOldDatabase();
});
afterAll(async () => {
  await client.query('drop schema if exists old_public cascade');
  await client.query('drop schema if exists old_auth cascade');
  await client.end();
});
beforeEach(() => client.query('begin'));
afterEach(() => client.query('rollback'));

describe('importFromSupabase', () => {
  it('copies accounts and every table with their ids, leaving out what the new database has', async () => {
    const report = await run();

    expect(
      Object.fromEntries(report.tables.map((t) => [t.table, [t.source, t.copied, t.skipped]])),
    ).toEqual({
      users: [2, 2, 0],
      plants_catalog: [2, 1, 1], // the built-in tomato is already there
      care_rules: [expect.any(Number), 1, expect.any(Number)],
      beds: [1, 1, 0],
      plantings: [1, 1, 0],
      tasks: [1, 1, 0],
      task_plantings: [1, 1, 0],
      plant_photos: [1, 1, 0],
      user_preferences: [2, 2, 0],
      calendar_credentials: [1, 0, 1], // only with withCalendar
      plant_lookup_cache: [1, 1, 0],
    });

    expect(
      await one(
        'select id, email, google_sub, password_hash, created_at from users order by created_at',
      ),
    ).toEqual([
      {
        id: DEV,
        email: 'dev@samwise.local',
        google_sub: null,
        password_hash: HASH,
        created_at: new Date('2026-05-01T10:00:00Z'),
      },
      // A Google identity carries over; an empty password is no password.
      {
        id: PREVIEW,
        email: 'Preview@Samwise.local',
        google_sub: '1098765',
        password_hash: null,
        created_at: new Date('2026-05-02T10:00:00Z'),
      },
    ]);
    expect(await one('select gaps from beds where id = $1', [BED])).toEqual([{ gaps: [[1, 2]] }]);
    expect(
      await one('select uses, flowering_months from plants_catalog where id = $1', [SAGE]),
    ).toEqual([{ uses: ['herb', 'ornamental'], flowering_months: [5, 6, 7] }]);
    expect(
      await one(
        'select due_date, completed_at, google_calendar_event_id from tasks where id = $1',
        [TASK],
      ),
    ).toEqual([
      {
        due_date: '2026-05-10',
        completed_at: new Date('2026-05-11T08:30:00Z'),
        google_calendar_event_id: 'evt-1',
      },
    ]);
    expect((await one('select attribution from plant_photos'))[0]!.attribution).toMatchObject({
      author: 'Jane',
    });
    expect(await one('select count(*)::int as n from calendar_credentials')).toEqual([{ n: 0 }]);
    expect(report.files).toBe(0);
  });

  it('gives accounts new emails on request, e.g. the owner’s Google address', async () => {
    await run({ renames: { 'DEV@samwise.local': 'gardener@gmail.com' } });
    expect(await one('select email from users where id = $1', [DEV])).toEqual([
      { email: 'gardener@gmail.com' },
    ]);
  });

  it('refuses a rename of an account that doesn’t exist', async () => {
    await expect(run({ renames: { 'nobody@samwise.local': 'x@gmail.com' } })).rejects.toThrow(
      /no account to rename: nobody@samwise.local/,
    );
  });

  it('copies the calendar connection only when asked (at the cutover)', async () => {
    await run({ withCalendar: true });
    expect(
      await one('select user_id, refresh_token, calendar_id from calendar_credentials'),
    ).toEqual([{ user_id: DEV, refresh_token: 'r-1', calendar_id: 'cal-1' }]);
  });

  it('refuses a target that already has accounts', async () => {
    await client.query(`insert into users (email) values ('someone@example.com')`);
    await expect(run()).rejects.toThrow(ImportError);
    await expect(run()).rejects.toThrow(/already has accounts/);
  });

  it('refuses a source with a column the new database has no place for', async () => {
    await client.query('alter table old_public.beds add column colour text');
    await expect(run()).rejects.toThrow(/no place for: beds.colour/);
  });

  it('notices a copy that came out different', async () => {
    // A trigger that changes what's written stands in for any lossy conversion.
    await client.query(`create function pg_temp.rename_bed() returns trigger language plpgsql as
      $$ begin new.name := 'changed'; return new; end $$`);
    await client.query(
      `create trigger rename_bed before insert on beds for each row execute function pg_temp.rename_bed()`,
    );
    await expect(run()).rejects.toThrow(/beds.name of row .* differs after the copy/);
  });

  describe('uploaded photos', () => {
    beforeEach(() =>
      client.query(
        `insert into old_public.plant_photos (id, user_id, plant_id, kind, storage_path)
         values ($1, $2, $3, 'upload', $4)`,
        [PHOTO, DEV, SAGE, UPLOAD_PATH],
      ),
    );

    it('need the old storage to copy their files from', async () => {
      await expect(run()).rejects.toThrow(/1 uploaded photos need their files/);
    });

    it('are downloaded into the new photo folder under the same paths', async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'samwise-import-'));
      const download = vi.fn(async () => Buffer.from('jpeg bytes'));
      const report = await run({ photos: { download, storage: diskPhotoStorage(dir) } });

      expect(download).toHaveBeenCalledWith(UPLOAD_PATH);
      expect(readFileSync(path.join(dir, ...UPLOAD_PATH.split('/')), 'utf8')).toBe('jpeg bytes');
      expect(report.files).toBe(1);
      expect(await one('select storage_path from plant_photos where id = $1', [PHOTO])).toEqual([
        { storage_path: UPLOAD_PATH },
      ]);
    });
  });
});

describe('supabaseStorageDownloader', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches a file of the plant-photos bucket with the service key', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response('bytes');
    });
    const bytes = await supabaseStorageDownloader('http://127.0.0.1:54321/', 'key-1')('u/p/f.jpg');
    expect(bytes.toString()).toBe('bytes');
    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:54321/storage/v1/object/plant-photos/u/p/f.jpg',
      headers: { Authorization: 'Bearer key-1', apikey: 'key-1' },
    });
  });

  it('reports a file Supabase doesn’t give', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    await expect(supabaseStorageDownloader('http://x', 'k')('a/b/c.jpg')).rejects.toThrow(
      /answered 404/,
    );
  });
});
