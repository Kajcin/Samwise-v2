import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createDb } from './index.js';
import { migrate } from './migrate.js';

// apps/api/migrations, both from src/db (tsx) and from dist (built).
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(
  here,
  path.basename(here) === 'dist' ? '../migrations' : '../../migrations',
);

const db = createDb(loadConfig().DATABASE_URL);
try {
  const ran = await migrate(db, { dir, log: console.log });
  console.log(ran.length ? `${ran.length} migration(s) applied` : 'database is up to date');
} finally {
  await db.destroy();
}
