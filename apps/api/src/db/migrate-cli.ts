import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './index.js';
import { migrate } from './migrate.js';

// apps/api/migrations, both from src/db (tsx) and from dist (built).
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(
  here,
  path.basename(here) === 'dist' ? '../migrations' : '../../migrations',
);

// Only the database is needed, not the rest of the app's settings.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL (apps/api/.env has it for development).');
  process.exit(1);
}
const db = createDb(url);
try {
  const ran = await migrate(db, { dir, log: console.log });
  console.log(ran.length ? `${ran.length} migration(s) applied` : 'database is up to date');
} finally {
  await db.destroy();
}
