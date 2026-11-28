// The nightly job: tops up every plant's tasks (the old pg_cron job top_up_recurring_tasks)
// and deletes expired sessions.
import { sql } from 'kysely';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';
import { syncPlantTasks } from '../tasks/sync.js';

export interface NightlyResult {
  plants: number;
  expiredSessions: number;
}

/**
 * Adds the tasks that have come into the planning windows for every plant with active
 * plantings. Only adds: idempotent, and it catches up after missed nights.
 */
export async function topUpTasks(db: Db, today: string): Promise<number> {
  const growing = await db
    .selectFrom('plantings')
    .select(['user_id', 'plant_id'])
    .distinct()
    .where('status', '=', 'active')
    .execute();
  for (const { user_id, plant_id } of growing) {
    await db
      .transaction()
      .execute((trx) => syncPlantTasks(trx, user_id, plant_id, { today, prune: false }));
  }
  return growing.length;
}

export async function deleteExpiredSessions(db: Db, now: Date): Promise<number> {
  const result = await db.deleteFrom('sessions').where('expires_at', '<=', now).executeTakeFirst();
  return Number(result.numDeletedRows);
}

/**
 * Runs the nightly work, unless another process is already running it (an advisory lock,
 * in case two API instances ever run at once). Returns null when it was skipped.
 */
export async function runNightly(db: Db, now: Date): Promise<NightlyResult | null> {
  return db.connection().execute(async (conn) => {
    const { rows } = await sql<{ locked: boolean }>`
      select pg_try_advisory_lock(hashtext('samwise-nightly')) as locked`.execute(conn);
    if (!rows[0]?.locked) return null;
    try {
      const plants = await topUpTasks(conn, utcToday(now));
      const expiredSessions = await deleteExpiredSessions(conn, now);
      return { plants, expiredSessions };
    } finally {
      await sql`select pg_advisory_unlock(hashtext('samwise-nightly'))`.execute(conn);
    }
  });
}

/** Milliseconds from `now` until the next `hour`:00 UTC. */
export function msUntilNextRun(now: Date, hour = 3): number {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0, 0),
  );
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

/**
 * Runs the nightly job now (a home server may have been off overnight) and then every day
 * at 03:00 UTC. Returns a function that stops it.
 */
export function scheduleNightly(
  db: Db,
  log: { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void },
): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const run = async () => {
    try {
      const result = await runNightly(db, new Date());
      if (result) log.info(result, 'nightly job done');
    } catch (err) {
      log.error({ err }, 'nightly job failed');
    }
    if (!stopped) timer = setTimeout(run, msUntilNextRun(new Date()));
  };
  void run();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
