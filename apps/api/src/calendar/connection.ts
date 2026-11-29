// Connecting and disconnecting Google Calendar, and the connection's status. Ports of the
// old Edge Functions connect-calendar and disconnect-calendar and the SQL function
// calendar_connection_status.
import type { CalendarStatus } from '@samwise/shared';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';
import { InvalidGrantError, type CalendarGoogle } from './google.js';
import { queueUpcomingTaskEvents } from './outbox.js';

export async function calendarStatus(
  db: Db,
  userId: string,
  available: boolean,
): Promise<CalendarStatus> {
  const credentials = await db
    .selectFrom('calendar_credentials')
    .select('disconnected_reason')
    .where('user_id', '=', userId)
    .executeTakeFirst();
  const { pending } = await db
    .selectFrom('calendar_outbox')
    .select((eb) => eb.fn.countAll<string>().as('pending'))
    .where('user_id', '=', userId)
    .executeTakeFirstOrThrow();
  return {
    available,
    status: credentials ? (credentials.disconnected_reason ?? 'connected') : 'not_connected',
    pending: Number(pending),
  };
}

/**
 * Finishes the OAuth flow: exchanges the code, finds or creates the Samwise calendar,
 * stores the credentials, and queues every upcoming task for the calendar (the worker
 * puts them there). Connecting again repairs a broken connection. Returns how many tasks
 * were queued.
 */
export async function connectCalendar(
  db: Db,
  google: CalendarGoogle,
  userId: string,
  code: string,
  codeVerifier: string,
  now: Date,
): Promise<{ calendarId: string; queued: number }> {
  const tokens = await google.exchangeCode(code, codeVerifier);
  const stored = await db
    .selectFrom('calendar_credentials')
    .select('calendar_id')
    .where('user_id', '=', userId)
    .executeTakeFirst();
  const storedCalendarId = stored?.calendar_id ?? null;
  const calendarId = await google.ensureCalendar(tokens.access_token, storedCalendarId);

  return db.transaction().execute(async (trx) => {
    // A different calendar than before: stored event ids point into the old (deleted or
    // abandoned) one.
    if (calendarId !== storedCalendarId) {
      await trx
        .updateTable('tasks')
        .set({ google_calendar_event_id: null })
        .where('user_id', '=', userId)
        .where('google_calendar_event_id', 'is not', null)
        .execute();
    }
    const credentials = { ...tokens, calendar_id: calendarId, disconnected_reason: null };
    await trx
      .insertInto('calendar_credentials')
      .values({ user_id: userId, ...credentials })
      .onConflict((oc) => oc.column('user_id').doUpdateSet(credentials))
      .execute();

    // Tasks created before connecting never reached the calendar, and after a broken
    // connection the existing events may be out of date: queue every upcoming task,
    // finished or not (finished ones show with a ✓). Event ids derive from task ids, so
    // this never duplicates an event.
    await queueUpcomingTaskEvents(trx, userId, utcToday(now));
    const { queued } = await trx
      .selectFrom('calendar_outbox')
      .select((eb) => eb.fn.countAll<string>().as('queued'))
      .where('user_id', '=', userId)
      .executeTakeFirstOrThrow();
    return { calendarId, queued: Number(queued) };
  });
}

/**
 * Deletes the Samwise calendar, revokes Samwise's access, and forgets the connection.
 * If deleting the calendar fails, nothing is forgotten, so the user can try again.
 * `calendarDeleted` is false when Samwise had no access left to delete it with.
 */
export async function disconnectCalendar(
  db: Db,
  google: CalendarGoogle,
  userId: string,
  log?: { warn: (obj: object, msg: string) => void },
): Promise<{ calendarDeleted: boolean }> {
  const credentials = await db
    .selectFrom('calendar_credentials')
    .select(['refresh_token', 'calendar_id'])
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!credentials) return { calendarDeleted: false };

  let calendarDeleted = false;
  if (credentials.refresh_token) {
    let accessToken: string | null = null;
    try {
      accessToken = (await google.refreshAccessToken(credentials.refresh_token)).access_token;
    } catch (err) {
      // Access was removed in Google meanwhile: nothing left to delete or revoke with.
      if (!(err instanceof InvalidGrantError)) throw err;
    }
    if (accessToken) {
      await google.deleteCalendar(accessToken, credentials.calendar_id); // an already-deleted one counts
      calendarDeleted = true;
      try {
        await google.revokeToken(credentials.refresh_token);
      } catch (err) {
        // The calendar is gone and we forget the token below; the grant then just lingers
        // in the user's Google account, where they can remove it.
        log?.warn({ err }, 'token revoke failed');
      }
    }
  }

  await db.transaction().execute(async (trx) => {
    await trx.deleteFrom('calendar_credentials').where('user_id', '=', userId).execute();
    await trx.deleteFrom('calendar_outbox').where('user_id', '=', userId).execute();
    await trx
      .updateTable('tasks')
      .set({ google_calendar_event_id: null })
      .where('user_id', '=', userId)
      .where('google_calendar_event_id', 'is not', null)
      .execute();
  });
  return { calendarDeleted };
}
