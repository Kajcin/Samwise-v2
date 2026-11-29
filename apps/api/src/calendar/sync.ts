// The calendar worker's round: brings queued tasks' events in line with the tasks.
// Port of the old Edge Function calendar-sync (sync.ts), reading the outbox (migration
// 0004) instead of receiving webhooks.
import type { Language, Task } from '@samwise/shared';
import type { Db } from '../db/index.js';
import type { CalendarCredentialsTable } from '../db/schema.js';
import type { Selectable } from 'kysely';
import { getPreferences } from '../preferences/routes.js';
import { listTasks } from '../tasks/service.js';
import { toEventTask } from './events.js';
import {
  CalendarGoneError,
  eventIdForTask,
  GoogleApiError,
  InvalidGrantError,
  type CalendarGoogle,
} from './google.js';

/** Queued tasks taken per round; a full round is followed by another straight away. */
export const BATCH_SIZE = 50;
/** A claimed row is left to its worker this long, then another round may take it. */
const LEASE_MS = 5 * 60_000;
/** Reuse the cached access token unless it expires within this margin. */
const TOKEN_MARGIN_MS = 60_000;
const MAX_RETRY_DELAY_MS = 6 * 3600_000;

export interface SyncSummary {
  /** Queued tasks taken this round. */
  claimed: number;
  synced: number;
  deleted: number;
  /** Will be retried later. */
  failed: number;
  /** Users whose connection broke this round (access revoked, calendar deleted). */
  disconnected: number;
  /** Rows dropped because their user has no working connection (any more). */
  dropped: number;
}

interface Claimed {
  task_id: string;
  user_id: string;
  event_id: string | null;
  revision: string;
  attempts: number;
}

type Log = { warn: (obj: object, msg: string) => void };

/** Wait before retry number `attempts`: 1, 2, 4… minutes, at most 6 hours. */
export function retryDelayMs(attempts: number): number {
  return Math.min(2 ** Math.max(attempts - 1, 0) * 60_000, MAX_RETRY_DELAY_MS);
}

/**
 * Takes up to BATCH_SIZE queued tasks that are due, and for each one creates or updates
 * its event (the task as it is now: queued changes may have been superseded) or deletes it
 * (the task is gone). A row is removed once Google has the change, unless the task was
 * queued again meanwhile; a failure is retried later, with growing waits.
 */
export async function syncCalendarOutbox(
  db: Db,
  google: CalendarGoogle,
  now: Date,
  log?: Log,
): Promise<SyncSummary> {
  const summary: SyncSummary = {
    claimed: 0,
    synced: 0,
    deleted: 0,
    failed: 0,
    disconnected: 0,
    dropped: 0,
  };
  // Claiming pushes next_attempt_at out by the lease, so a second worker (should one ever
  // run) skips these rows; SKIP LOCKED keeps two claims from waiting on each other.
  const claimed: Claimed[] = await db
    .updateTable('calendar_outbox')
    .set({ next_attempt_at: new Date(now.getTime() + LEASE_MS) })
    .where(
      'task_id',
      'in',
      db
        .selectFrom('calendar_outbox')
        .select('task_id')
        .where('next_attempt_at', '<=', now)
        .orderBy('next_attempt_at')
        .limit(BATCH_SIZE)
        .forUpdate()
        .skipLocked(),
    )
    .returning(['task_id', 'user_id', 'event_id', 'revision', 'attempts'])
    .execute();
  summary.claimed = claimed.length;

  const byUser = new Map<string, Claimed[]>();
  for (const item of claimed) {
    byUser.set(item.user_id, [...(byUser.get(item.user_id) ?? []), item]);
  }
  for (const [userId, items] of byUser) {
    await syncUser(db, google, now, userId, items, summary, log);
  }
  return summary;
}

async function syncUser(
  db: Db,
  google: CalendarGoogle,
  now: Date,
  userId: string,
  items: Claimed[],
  summary: SyncSummary,
  log?: Log,
): Promise<void> {
  const credentials = await db
    .selectFrom('calendar_credentials')
    .selectAll()
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!credentials?.refresh_token || credentials.disconnected_reason) {
    summary.dropped += await dropQueue(db, userId);
    return;
  }
  const refreshToken = credentials.refresh_token;
  const withAccessToken = accessTokens(db, google, now, credentials, refreshToken);
  const calendarId = credentials.calendar_id;

  const ids = items.map((i) => i.task_id);
  const language: Language = (await getPreferences(db, userId)).language ?? 'en';
  const tasks = new Map<string, Task>(
    (await listTasks(db, userId, { status: 'all', ids })).map((t) => [t.id, t]),
  );
  const storedEventIds = new Map(
    (
      await db
        .selectFrom('tasks')
        .select(['id', 'google_calendar_event_id'])
        .where('id', 'in', ids)
        .execute()
    ).map((t) => [t.id, t.google_calendar_event_id]),
  );

  for (const item of items) {
    try {
      const task = tasks.get(item.task_id);
      if (task) {
        const stored = storedEventIds.get(task.id) ?? null;
        const event = toEventTask(task, stored, language);
        const eventId = await withAccessToken((token) =>
          google.upsertEvent(token, calendarId, event),
        );
        if (eventId !== stored) {
          await db
            .updateTable('tasks')
            .set({ google_calendar_event_id: eventId })
            .where('id', '=', task.id)
            .execute();
        }
        summary.synced++;
      } else {
        // No stored id (a task deleted before it was ever synced) still has a predictable one.
        const eventId = item.event_id ?? eventIdForTask(item.task_id);
        await withAccessToken((token) => google.deleteEvent(token, calendarId, eventId));
        summary.deleted++;
      }
      await db
        .deleteFrom('calendar_outbox')
        .where('task_id', '=', item.task_id)
        .where('revision', '=', item.revision) // queued again meanwhile: another round
        .execute();
    } catch (err) {
      if (err instanceof InvalidGrantError) {
        // The user removed Samwise's access: forget the tokens, keep the calendar id so
        // reconnecting reuses the calendar.
        await db
          .updateTable('calendar_credentials')
          .set({
            refresh_token: null,
            access_token: null,
            expires_at: null,
            disconnected_reason: 'revoked',
          })
          .where('user_id', '=', userId)
          .where('refresh_token', '=', refreshToken)
          .execute();
        return disconnected(db, userId, summary, log, 'revoked');
      }
      if (err instanceof CalendarGoneError) {
        // The Samwise calendar was deleted in Google: stop until the user reconnects.
        await db
          .updateTable('calendar_credentials')
          .set({ disconnected_reason: 'calendar_deleted' })
          .where('user_id', '=', userId)
          .where('calendar_id', '=', calendarId)
          .execute();
        return disconnected(db, userId, summary, log, 'calendar_deleted');
      }
      const attempts = item.attempts + 1;
      await db
        .updateTable('calendar_outbox')
        .set({
          attempts,
          next_attempt_at: new Date(now.getTime() + retryDelayMs(attempts)),
          last_error: err instanceof Error ? err.message.slice(0, 1000) : String(err),
        })
        .where('task_id', '=', item.task_id)
        .where('revision', '=', item.revision)
        .execute();
      summary.failed++;
      log?.warn({ err, taskId: item.task_id, attempts }, 'calendar sync failed; will retry');
    }
  }
}

async function disconnected(
  db: Db,
  userId: string,
  summary: SyncSummary,
  log: Log | undefined,
  reason: string,
): Promise<void> {
  summary.disconnected++;
  summary.dropped += await dropQueue(db, userId);
  log?.warn({ userId, reason }, 'calendar connection broke; the user has to reconnect');
}

/** Nothing queued for a user without a working connection can be synced; reconnecting resyncs all. */
async function dropQueue(db: Db, userId: string): Promise<number> {
  const result = await db
    .deleteFrom('calendar_outbox')
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return Number(result.numDeletedRows);
}

/**
 * Runs Google calls with the cached access token, or a fresh one (saved for next time) if
 * it's expiring or Google rejects it.
 */
function accessTokens(
  db: Db,
  google: CalendarGoogle,
  now: Date,
  credentials: Selectable<CalendarCredentialsTable>,
  refreshToken: string,
) {
  let current =
    credentials.access_token &&
    credentials.expires_at &&
    credentials.expires_at.getTime() - now.getTime() > TOKEN_MARGIN_MS
      ? credentials.access_token
      : null;

  const fresh = async (): Promise<string> => {
    const token = await google.refreshAccessToken(refreshToken);
    // Unless the user re-made the connection meanwhile (another refresh token).
    await db
      .updateTable('calendar_credentials')
      .set(token)
      .where('user_id', '=', credentials.user_id)
      .where('refresh_token', '=', refreshToken)
      .execute();
    current = token.access_token;
    return current;
  };

  return async <T>(call: (accessToken: string) => Promise<T>): Promise<T> => {
    if (!current) return call(await fresh());
    try {
      return await call(current);
    } catch (err) {
      if (err instanceof GoogleApiError && err.status === 401) return call(await fresh());
      throw err;
    }
  };
}
