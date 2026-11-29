// Copies the old app's data (the local Supabase database) into an empty Samwise database.
// The old database is only read. See docs/MIGRATION-PLAN.md, phase 6.
//
// Usage (from apps/api):
//   pnpm import:supabase --target postgres://samwise:samwise@127.0.0.1:55432/samwise_import
//   pnpm import:supabase --rename dev@samwise.local=you@gmail.com --with-calendar
//
// Options:
//   --source <url>       the old database (default: the local Supabase, 127.0.0.1:54322)
//   --target <url>       the new database (default: DATABASE_URL); must be migrated and empty
//   --rename <old=new>   give an account a new email (repeatable), e.g. your Google address,
//                        so your first Google sign-in claims the account
//   --with-calendar      also copy the Google Calendar connection (only at the cutover)
//   --photo-dir <dir>    where uploaded photos go (default: PHOTO_DIR, else storage/photos)
//   --supabase-url <url> the old Supabase API, for uploaded photos (default 127.0.0.1:54321)
//   --dry-run            copy, print the counts, then roll back
// Uploaded photos need the old project's service key in SUPABASE_SERVICE_ROLE_KEY
// (`npx supabase status -o env` in the old repo prints it).
import { parseArgs } from 'node:util';
import pg from 'pg';
import { importFromSupabase, ImportError, supabaseStorageDownloader } from '../import/supabase.js';
import { diskPhotoStorage } from '../photos/storage.js';

const { values } = parseArgs({
  // pnpm may pass on the `--` before the options.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    source: { type: 'string', default: 'postgres://postgres:postgres@127.0.0.1:54322/postgres' },
    target: { type: 'string', default: process.env.DATABASE_URL },
    rename: { type: 'string', multiple: true, default: [] },
    'with-calendar': { type: 'boolean', default: false },
    'photo-dir': { type: 'string', default: process.env.PHOTO_DIR ?? 'storage/photos' },
    'supabase-url': { type: 'string', default: 'http://127.0.0.1:54321' },
    'dry-run': { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(`Import failed: ${message}`);
  process.exit(1);
}

if (!values.target) fail('no target: pass --target or set DATABASE_URL');
const where = (url: string) => {
  const u = new URL(url);
  return `${u.hostname}:${u.port}${u.pathname}`;
};
if (where(values.source) === where(values.target)) {
  fail('the source and the target are the same database');
}
const renames: Record<string, string> = {};
for (const pair of values.rename) {
  const [from, to] = pair.split('=');
  if (!from || !to || !to.includes('@')) fail(`--rename wants old=new emails, got "${pair}"`);
  renames[from] = to;
}

// Read-only on the server's side too: the old database can't be written by mistake.
const source = new pg.Client({
  connectionString: values.source,
  options: '-c default_transaction_read_only=on',
});
const target = new pg.Client({ connectionString: values.target });
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

try {
  await source.connect();
  await target.connect();
  await source.query('begin transaction isolation level repeatable read read only');
  await target.query('begin');
  const report = await importFromSupabase(source, target, {
    renames,
    withCalendar: values['with-calendar'],
    photos: serviceKey
      ? {
          download: supabaseStorageDownloader(values['supabase-url'], serviceKey),
          storage: diskPhotoStorage(values['photo-dir']),
        }
      : null,
  });
  await source.query('rollback');

  console.table(
    report.tables.map((t) => ({
      table: t.table,
      old: t.source,
      copied: t.copied,
      skipped: t.skipped,
      note: t.note ?? '',
    })),
  );
  console.log(`Uploaded photo files copied: ${report.files}`);
  for (const [from, to] of Object.entries(renames)) console.log(`Renamed ${from} → ${to}`);

  if (values['dry-run']) {
    await target.query('rollback');
    console.log('Dry run: nothing was saved.');
  } else {
    await target.query('commit');
    console.log(`Imported into ${new URL(values.target).pathname.slice(1)}.`);
  }
} catch (err) {
  await target.query('rollback').catch(() => {});
  fail(err instanceof ImportError ? err.message : err instanceof Error ? err.message : String(err));
} finally {
  await source.end().catch(() => {});
  await target.end().catch(() => {});
}
