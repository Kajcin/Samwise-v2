// Google Calendar sync: what gets queued, the worker, connecting and disconnecting.
// Ports of ../Samwise/supabase/functions/{calendar-sync,connect-calendar,disconnect-calendar}
// tests and the calendar parts of the old SQL tests 0007-0010, 0012, 0018 and 0019, with
// a fake Google in place of the real one.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { disconnectCalendar } from '../src/calendar/connection.js';
import {
  CalendarGoneError,
  eventIdForTask,
  GoogleApiError,
  InvalidGrantError,
  type CalendarGoogle,
  type EventTask,
} from '../src/calendar/google.js';
import { retryDelayMs, syncCalendarOutbox } from '../src/calendar/sync.js';
import { createTestDb } from './db.js';
import { buildTestApp, cookieFrom, resetUserData, signedInUser } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());

const TOMATO = 'a0000000-0000-0000-0000-000000000001'; // seed +0, transplant +21, fertilize /14, harvest +75
const NOW = new Date('2027-04-10T08:00:00Z');
const TODAY = '2027-04-10';
const IN_AN_HOUR = new Date(NOW.getTime() + 3600_000);

/** An in-memory Google: calendars of events, and a log of what was asked. */
function fakeGoogle() {
  const calendars = new Map<string, Map<string, EventTask>>([['cal-1', new Map()]]);
  let created = 0;
  const log = {
    refreshed: 0,
    revoked: [] as string[],
    upserts: [] as { token: string; calendarId: string; task: EventTask }[],
    deletes: [] as { token: string; calendarId: string; eventId: string }[],
  };
  const google: CalendarGoogle = {
    authorizationUrl: (state, _verifier, hint) =>
      `https://google.test/auth?state=${state}&login_hint=${hint}`,
    exchangeCode: (code) =>
      code === 'bad'
        ? Promise.reject(new Error('code exchange failed: 400 invalid_grant'))
        : Promise.resolve({ refresh_token: 'r-1', access_token: 'a-1', expires_at: IN_AN_HOUR }),
    refreshAccessToken: () => {
      log.refreshed++;
      return Promise.resolve({ access_token: 'fresh', expires_at: IN_AN_HOUR });
    },
    revokeToken: (token) => {
      log.revoked.push(token);
      return Promise.resolve();
    },
    ensureCalendar: (_token, existing) => {
      if (existing && calendars.has(existing)) return Promise.resolve(existing);
      const id = `cal-new-${++created}`;
      calendars.set(id, new Map());
      return Promise.resolve(id);
    },
    deleteCalendar: (_token, calendarId) => {
      calendars.delete(calendarId);
      return Promise.resolve();
    },
    upsertEvent: (token, calendarId, task) => {
      log.upserts.push({ token, calendarId, task });
      const calendar = calendars.get(calendarId);
      if (!calendar) return Promise.reject(new CalendarGoneError(calendarId));
      const id = task.google_calendar_event_id ?? eventIdForTask(task.task_id!);
      calendar.set(id, task);
      return Promise.resolve(id);
    },
    deleteEvent: (token, calendarId, eventId) => {
      log.deletes.push({ token, calendarId, eventId });
      calendars.get(calendarId)?.delete(eventId);
      return Promise.resolve();
    },
  };
  return { google, calendars, log };
}

let fake = fakeGoogle();
beforeEach(async () => {
  await resetUserData(db);
  fake = fakeGoogle();
});
// The app calls whatever the current fake is.
const google: CalendarGoogle = {
  authorizationUrl: (...a) => fake.google.authorizationUrl(...a),
  exchangeCode: (...a) => fake.google.exchangeCode(...a),
  refreshAccessToken: (...a) => fake.google.refreshAccessToken(...a),
  revokeToken: (...a) => fake.google.revokeToken(...a),
  ensureCalendar: (...a) => fake.google.ensureCalendar(...a),
  deleteCalendar: (...a) => fake.google.deleteCalendar(...a),
  upsertEvent: (...a) => fake.google.upsertEvent(...a),
  deleteEvent: (...a) => fake.google.deleteEvent(...a),
};
const app = buildTestApp({ db, now: () => NOW, calendar: google });
const sync = (now = NOW) => syncCalendarOutbox(db, google, now);

type User = Awaited<ReturnType<typeof signedInUser>>;
const signIn = (email = 'a@example.com') => signedInUser(db, email, NOW);

function call(
  user: User,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url, cookies: user.cookies, ...(payload ? { payload } : {}) });
}

async function connect(
  user: User,
  values: {
    refresh_token?: string | null;
    access_token?: string | null;
    expires_at?: Date | null;
    disconnected_reason?: 'revoked' | 'calendar_deleted' | null;
  } = {},
) {
  await db
    .insertInto('calendar_credentials')
    .values({
      user_id: user.id,
      refresh_token: 'r-1',
      access_token: 'cached',
      expires_at: IN_AN_HOUR,
      calendar_id: 'cal-1',
      disconnected_reason: null,
      ...values,
    })
    .execute();
}

async function manualTask(user: User, due_date = '2027-04-20', task_type = 'mulch') {
  const res = await call(user, 'POST', '/api/tasks', { task_type, due_date });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

async function bedWithTomato(user: User, name = 'Herbs', planted = TODAY) {
  const bed = (await call(user, 'POST', '/api/beds', { name, rows: 2, cols: 2 })).json();
  const planting = (
    await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
      plant_id: TOMATO,
      row: 0,
      col: 1,
      planted_date: planted,
    })
  ).json();
  return { bed, planting };
}

async function queued(userId?: string) {
  let q = db.selectFrom('calendar_outbox').selectAll().orderBy('task_id');
  if (userId) q = q.where('user_id', '=', userId);
  return q.execute();
}
const queuedIds = async (userId?: string) => (await queued(userId)).map((r) => r.task_id).sort();
const clearQueue = () => db.deleteFrom('calendar_outbox').execute();

async function tasksOf(userId: string) {
  return db
    .selectFrom('tasks')
    .select(['id', 'due_date', 'task_type', 'google_calendar_event_id'])
    .where('user_id', '=', userId)
    .orderBy('due_date')
    .execute();
}

// --- What gets queued --------------------------------------------------------------------

describe('queueing task changes for the calendar', () => {
  it('queues a new manual task and its completion, with nothing for users without a working connection', async () => {
    const connected = await signIn('a@example.com');
    await connect(connected);
    const id = await manualTask(connected);
    expect(await queuedIds()).toEqual([id]);

    await clearQueue();
    await call(connected, 'PATCH', `/api/tasks/${id}`, { completed: true });
    expect(await queuedIds()).toEqual([id]);

    for (const [email, values] of [
      ['never@example.com', null],
      ['revoked@example.com', { refresh_token: null, disconnected_reason: 'revoked' as const }],
      ['deleted@example.com', { disconnected_reason: 'calendar_deleted' as const }],
    ] as const) {
      const user = await signIn(email);
      if (values) await connect(user, values);
      const taskId = await manualTask(user);
      await call(user, 'PATCH', `/api/tasks/${taskId}`, { completed: true });
      expect(await queued(user.id)).toEqual([]);
    }
  });

  it('queues every task a planting generates, and the events of tasks a removed planting takes with it', async () => {
    const user = await signIn();
    await connect(user);
    const { planting } = await bedWithTomato(user);
    const generated = (await tasksOf(user.id)).map((t) => t.id).sort();
    expect(generated.length).toBeGreaterThan(3);
    expect(await queuedIds()).toEqual(generated);

    // Synced since: the events have ids; taking the plant out deletes them.
    await db.updateTable('tasks').set({ google_calendar_event_id: 'evt-old' }).execute();
    await clearQueue();
    await call(user, 'DELETE', `/api/plantings/${planting.id}`);
    expect(await tasksOf(user.id)).toEqual([]);
    const rows = await queued();
    expect(rows.map((r) => r.task_id).sort()).toEqual(generated);
    expect(rows.every((r) => r.event_id === 'evt-old')).toBe(true);
  });

  it('queues a second planting’s changed tasks (their places), not the tasks it leaves alone', async () => {
    const user = await signIn();
    await connect(user);
    const { bed } = await bedWithTomato(user);
    await clearQueue();
    await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
      plant_id: TOMATO,
      row: 1,
      col: 1,
      planted_date: TODAY,
    });
    const shared = await db
      .selectFrom('task_plantings')
      .select('task_id')
      .groupBy('task_id')
      .having((eb) => eb.fn.countAll(), '>', 1)
      .execute();
    expect(shared.length).toBeGreaterThan(0);
    expect(await queuedIds()).toEqual(shared.map((s) => s.task_id).sort());
  });

  it('a language change queues the upcoming events (their titles), not past ones', async () => {
    const user = await signIn();
    await connect(user);
    const past = await manualTask(user, '2027-03-01');
    const upcoming = await manualTask(user, '2027-05-01');
    const today = await manualTask(user, TODAY);
    await clearQueue();

    // A first preference of English changes nothing: events were English already.
    await call(user, 'PUT', '/api/preferences', { language: 'en' });
    expect(await queuedIds()).toEqual([]);

    await call(user, 'PUT', '/api/preferences', { language: 'cs' });
    expect(await queuedIds()).toEqual([upcoming, today].sort());
    expect(await queuedIds()).not.toContain(past);

    await clearQueue();
    await call(user, 'PUT', '/api/preferences', { language: 'cs' });
    await call(user, 'PUT', '/api/preferences', { language: 'en', only_if_unset: true });
    expect(await queuedIds()).toEqual([]);
  });

  it('a first preference of Czech queues the events too', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    await clearQueue();
    await call(user, 'PUT', '/api/preferences', { language: 'cs', only_if_unset: true });
    expect(await queuedIds()).toEqual([id]);
  });

  it('renaming a plant queues its upcoming tasks; editing its notes queues nothing', async () => {
    const user = await signIn();
    await connect(user);
    const own = (await call(user, 'POST', `/api/plants/${TOMATO}/copy`, { lang: 'en' })).json();
    const bed = (await call(user, 'POST', '/api/beds', { name: 'Herbs', rows: 1, cols: 1 })).json();
    await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
      plant_id: own.id,
      row: 0,
      col: 0,
      planted_date: TODAY,
    });
    // A past task of the plant keeps its event's text.
    await db
      .insertInto('tasks')
      .values({ user_id: user.id, plant_id: own.id, task_type: 'prune', due_date: '2027-03-01' })
      .execute();
    const upcoming = (await tasksOf(user.id))
      .filter((t) => t.due_date >= TODAY)
      .map((t) => t.id)
      .sort();
    expect(upcoming.length).toBeLessThan((await tasksOf(user.id)).length);
    await clearQueue();

    await call(user, 'PATCH', `/api/plants/${own.id}`, { notes: 'Water well' });
    expect(await queuedIds()).toEqual([]);

    await call(user, 'PATCH', `/api/plants/${own.id}`, { name: 'Cherry tomato' });
    expect(await queuedIds()).toEqual(upcoming);
  });

  it('deleting a plant queues all its tasks’ events for deletion', async () => {
    const user = await signIn();
    await connect(user);
    const own = (await call(user, 'POST', `/api/plants/${TOMATO}/copy`, { lang: 'en' })).json();
    const bed = (await call(user, 'POST', '/api/beds', { name: 'Herbs', rows: 1, cols: 1 })).json();
    const planting = (
      await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
        plant_id: own.id,
        row: 0,
        col: 0,
        planted_date: TODAY,
      })
    ).json();
    const [first] = await tasksOf(user.id);
    await call(user, 'PATCH', `/api/tasks/${first!.id}`, { completed: true }); // kept as history
    await call(user, 'DELETE', `/api/plantings/${planting.id}`);
    expect((await tasksOf(user.id)).map((t) => t.id)).toEqual([first!.id]);
    await clearQueue();

    expect((await call(user, 'DELETE', `/api/plants/${own.id}`)).statusCode).toBe(204);
    expect(await queuedIds()).toEqual([first!.id]);
  });

  it('a cultivar’s name in the events: changing a planting’s cultivar or renaming it queues them', async () => {
    const user = await signIn();
    await connect(user);
    const cherry = (
      await call(user, 'POST', `/api/plants/${TOMATO}/cultivars`, { name: 'Cherry' })
    ).json();
    const { planting } = await bedWithTomato(user);
    const ofPlanting = async (plantingId: string) =>
      (
        await db
          .selectFrom('task_plantings')
          .innerJoin('tasks', 'tasks.id', 'task_plantings.task_id')
          .select('tasks.id')
          .where('task_plantings.planting_id', '=', plantingId)
          .where('tasks.due_date', '>=', TODAY)
          .execute()
      )
        .map((t) => t.id)
        .sort();
    const upcoming = await ofPlanting(planting.id);
    expect(upcoming.length).toBeGreaterThan(0);
    await clearQueue();

    await call(user, 'PATCH', `/api/plantings/${planting.id}`, { cultivar_id: cherry.id });
    expect(await queuedIds()).toEqual(upcoming);
    await clearQueue();
    await call(user, 'PATCH', `/api/plantings/${planting.id}`, { cultivar_id: cherry.id });
    expect(await queuedIds()).toEqual([]); // no change

    await call(user, 'PATCH', `/api/cultivars/${cherry.id}`, { notes: 'Sweet' });
    expect(await queuedIds()).toEqual([]);
    await call(user, 'PATCH', `/api/cultivars/${cherry.id}`, { name: 'Sungold' });
    expect(await queuedIds()).toEqual(upcoming);
  });

  it('renaming a bed, or a slot that moves its plants, queues the events that say where', async () => {
    const user = await signIn();
    await connect(user);
    const { bed } = await bedWithTomato(user);
    const other = await manualTask(user);
    const inBed = (await tasksOf(user.id))
      .map((t) => t.id)
      .filter((id) => id !== other)
      .sort();
    await clearQueue();

    await call(user, 'PATCH', `/api/beds/${bed.id}`, { name: 'Kitchen herbs' });
    expect(await queuedIds()).toEqual(inBed);

    // A slot right of the box: nothing moves.
    await clearQueue();
    await call(user, 'POST', `/api/beds/${bed.id}/slots`, { row: 0, col: 2 });
    expect(await queuedIds()).toEqual([]);

    // A slot above the box: everything moves down a row.
    await call(user, 'POST', `/api/beds/${bed.id}/slots`, { row: -1, col: 0 });
    expect(await queuedIds()).toEqual(inBed);
  });

  it('queuing a task again keeps one row, with a new revision and a fresh start', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    const [first] = await queued();
    await db
      .updateTable('calendar_outbox')
      .set({ attempts: 3, last_error: 'boom', next_attempt_at: IN_AN_HOUR })
      .execute();

    await call(user, 'PATCH', `/api/tasks/${id}`, { completed: true });
    const [again] = await queued();
    expect(again!.task_id).toBe(id);
    expect(BigInt(again!.revision)).toBeGreaterThan(BigInt(first!.revision));
    expect([again!.attempts, again!.last_error]).toEqual([0, null]);
    expect(again!.next_attempt_at.getTime()).toBeLessThan(IN_AN_HOUR.getTime());
  });
});

// --- The worker ----------------------------------------------------------------------------

describe('the calendar worker', () => {
  it('turns a queued task into an event with its plant and place, and stores the event id', async () => {
    const user = await signIn();
    await connect(user);
    await bedWithTomato(user);
    const tasks = await tasksOf(user.id);

    const summary = await sync();

    expect(summary).toMatchObject({ claimed: tasks.length, synced: tasks.length, failed: 0 });
    const seed = fake.log.upserts.find((u) => u.task.task_type === 'seed_start')!;
    expect(seed.token).toBe('cached');
    expect(seed.calendarId).toBe('cal-1');
    expect(seed.task).toMatchObject({
      plant_name: 'Tomato',
      plant_count: 1,
      location: 'Herbs: row 1 col 2',
      due_date: TODAY,
      language: 'en',
    });
    expect((await tasksOf(user.id)).map((t) => t.google_calendar_event_id)).toEqual(
      tasks.map((t) => eventIdForTask(t.id)),
    );
    expect(await queued()).toEqual([]);
    expect(fake.log.refreshed).toBe(0);
  });

  it('names the cultivar after its place', async () => {
    const user = await signIn();
    await connect(user);
    const cherry = (
      await call(user, 'POST', `/api/plants/${TOMATO}/cultivars`, { name: 'Cherry' })
    ).json();
    const bed = (await call(user, 'POST', '/api/beds', { name: 'Herbs', rows: 2, cols: 2 })).json();
    await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
      plant_id: TOMATO,
      cultivar_id: cherry.id,
      row: 0,
      col: 1,
      planted_date: TODAY,
    });

    await sync();

    const seed = fake.log.upserts.find((u) => u.task.task_type === 'seed_start')!;
    expect(seed.task.location).toBe('Herbs: row 1 col 2 (Cherry)');
  });

  it('syncs the task as it is now, in the user’s language', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    await db.updateTable('tasks').set({ completed_at: NOW }).where('id', '=', id).execute();
    await db.insertInto('user_preferences').values({ user_id: user.id, language: 'cs' }).execute();

    await sync();

    expect(fake.log.upserts.map((u) => [u.task.completed_at, u.task.language])).toEqual([
      [NOW.toISOString(), 'cs'],
    ]);
  });

  it('a stored event id is updated, not written back again', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    await db.updateTable('tasks').set({ google_calendar_event_id: 'evt-1' }).execute();
    await call(user, 'PATCH', `/api/tasks/${id}`, { completed: true });

    await sync();

    expect(fake.log.upserts.map((u) => u.task.google_calendar_event_id)).toEqual(['evt-1']);
    expect((await tasksOf(user.id))[0]!.google_calendar_event_id).toBe('evt-1');
  });

  it('a deleted task deletes its event, even one whose id was never stored', async () => {
    const user = await signIn();
    await connect(user);
    const { planting } = await bedWithTomato(user);
    const tasks = await tasksOf(user.id);
    await db
      .updateTable('tasks')
      .set({ google_calendar_event_id: 'evt-1' })
      .where('id', '=', tasks[0]!.id)
      .execute();
    await clearQueue();
    await call(user, 'DELETE', `/api/plantings/${planting.id}`);

    const summary = await sync();

    expect(summary.deleted).toBe(tasks.length);
    expect(fake.log.deletes.map((d) => d.eventId).sort()).toEqual(
      ['evt-1', ...tasks.slice(1).map((t) => eventIdForTask(t.id))].sort(),
    );
    expect(await queued()).toEqual([]);
  });

  it('an expiring access token is refreshed first and saved', async () => {
    const user = await signIn();
    await connect(user, { expires_at: new Date(NOW.getTime() + 30_000) });
    await manualTask(user);
    await manualTask(user, '2027-04-21');

    await sync();

    expect(fake.log.upserts.map((u) => u.token)).toEqual(['fresh', 'fresh']);
    expect(fake.log.refreshed).toBe(1);
    const saved = await db.selectFrom('calendar_credentials').selectAll().executeTakeFirstOrThrow();
    expect([saved.access_token, saved.expires_at]).toEqual(['fresh', IN_AN_HOUR]);
  });

  it('a cached token Google rejects is refreshed and the call retried once', async () => {
    const user = await signIn();
    await connect(user);
    await manualTask(user);
    const upsert = fake.google.upsertEvent;
    fake.google.upsertEvent = (token, calendarId, task) =>
      token === 'cached'
        ? Promise.reject(new GoogleApiError('event create failed: 401', 401))
        : upsert(token, calendarId, task);

    expect((await sync()).synced).toBe(1);
    expect(fake.log.refreshed).toBe(1);
    expect(fake.log.upserts.map((u) => u.token)).toEqual(['fresh']);
  });

  it('a revoked refresh token marks the connection revoked and drops the queue', async () => {
    const user = await signIn();
    await connect(user, { access_token: null, expires_at: null });
    await manualTask(user);
    await manualTask(user, '2027-04-21');
    fake.google.refreshAccessToken = () => Promise.reject(new InvalidGrantError('invalid_grant'));

    expect(await sync()).toMatchObject({ disconnected: 1, dropped: 2, synced: 0 });

    const credentials = await db
      .selectFrom('calendar_credentials')
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(credentials).toMatchObject({
      refresh_token: null,
      access_token: null,
      expires_at: null,
      calendar_id: 'cal-1', // kept: reconnecting reuses the calendar
      disconnected_reason: 'revoked',
    });
    expect(await queued()).toEqual([]);
    expect((await call(user, 'GET', '/api/calendar')).json()).toMatchObject({ status: 'revoked' });
  });

  it('a deleted Samwise calendar marks the connection broken', async () => {
    const user = await signIn();
    await connect(user);
    await manualTask(user);
    fake.calendars.delete('cal-1');

    expect(await sync()).toMatchObject({ disconnected: 1, dropped: 1 });
    const credentials = await db
      .selectFrom('calendar_credentials')
      .selectAll()
      .executeTakeFirstOrThrow();
    expect([credentials.disconnected_reason, credentials.refresh_token]).toEqual([
      'calendar_deleted',
      'r-1',
    ]);
  });

  it('other errors are retried later, waiting longer each time', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    const upsert = fake.google.upsertEvent;
    fake.google.upsertEvent = () =>
      Promise.reject(new GoogleApiError('event create failed: 500', 500));

    expect(await sync()).toMatchObject({ failed: 1, synced: 0, disconnected: 0 });
    let [row] = await queued();
    expect(row).toMatchObject({ task_id: id, attempts: 1, last_error: 'event create failed: 500' });
    expect(row!.next_attempt_at).toEqual(new Date(NOW.getTime() + 60_000));
    expect(
      (
        await db
          .selectFrom('calendar_credentials')
          .select('disconnected_reason')
          .executeTakeFirstOrThrow()
      ).disconnected_reason,
    ).toBeNull();

    // Not before its time; then again, failing a second time.
    expect((await sync(new Date(NOW.getTime() + 30_000))).claimed).toBe(0);
    await sync(new Date(NOW.getTime() + 60_000));
    [row] = await queued();
    expect(row!.attempts).toBe(2);
    expect(row!.next_attempt_at).toEqual(new Date(NOW.getTime() + 60_000 + 120_000));

    fake.google.upsertEvent = upsert;
    expect((await sync(new Date(NOW.getTime() + 180_000))).synced).toBe(1);
    expect(await queued()).toEqual([]);
  });

  it('waits 1, 2, 4… minutes between retries, at most 6 hours', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(retryDelayMs(30)).toBe(6 * 3600_000);
  });

  it('a task queued again while it was being synced gets another round', async () => {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    const upsert = fake.google.upsertEvent;
    fake.google.upsertEvent = async (token, calendarId, task) => {
      fake.google.upsertEvent = upsert;
      // The user completes it meanwhile.
      await call(user, 'PATCH', `/api/tasks/${id}`, { completed: true });
      return upsert(token, calendarId, task);
    };

    await sync();
    expect(await queuedIds()).toEqual([id]);
    await sync();
    expect(await queued()).toEqual([]);
    expect(fake.log.upserts.map((u) => Boolean(u.task.completed_at))).toEqual([false, true]);
  });

  it('drops what is queued for a user whose connection broke meanwhile', async () => {
    const user = await signIn();
    await connect(user);
    await manualTask(user);
    await db
      .updateTable('calendar_credentials')
      .set({ disconnected_reason: 'calendar_deleted' })
      .execute();

    expect(await sync()).toMatchObject({ dropped: 1, synced: 0 });
    expect(fake.log.upserts).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it('keeps users apart: each one’s events go to their own calendar', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    await connect(a);
    fake.calendars.set('cal-b', new Map());
    await db
      .insertInto('calendar_credentials')
      .values({
        user_id: b.id,
        refresh_token: 'r-b',
        access_token: 'cached-b',
        expires_at: IN_AN_HOUR,
        calendar_id: 'cal-b',
      })
      .execute();
    const taskA = await manualTask(a);
    const taskB = await manualTask(b);

    await sync();

    expect([...fake.calendars.get('cal-1')!.keys()]).toEqual([eventIdForTask(taskA)]);
    expect([...fake.calendars.get('cal-b')!.keys()]).toEqual([eventIdForTask(taskB)]);
    expect(fake.log.upserts.find((u) => u.calendarId === 'cal-b')!.token).toBe('cached-b');
  });
});

// --- Connecting -----------------------------------------------------------------------------

describe('connecting Google Calendar', () => {
  /** Starts the flow and comes back from Google with `query` (state filled in unless given). */
  async function connectFlow(user: User, query: Record<string, string> = { code: 'code-1' }) {
    const start = await call(user, 'GET', '/api/calendar/connect');
    expect(start.statusCode).toBe(302);
    const state = new URL(start.headers.location as string).searchParams.get('state')!;
    const cookie = cookieFrom(start, 'samwise_calendar_oauth')!;
    expect(cookie).toMatchObject({ httpOnly: true, path: '/api/calendar', sameSite: 'Lax' });
    const params = new URLSearchParams({ state, ...query });
    return app.inject({
      method: 'GET',
      url: `/api/calendar/callback?${params}`,
      cookies: { ...user.cookies, samwise_calendar_oauth: cookie.value },
    });
  }

  it('sends the user to Google with their email as a hint', async () => {
    const user = await signIn();
    const res = await call(user, 'GET', '/api/calendar/connect');
    expect(res.headers.location).toMatch(
      /^https:\/\/google\.test\/auth\?state=[\w-]+&login_hint=a@example\.com$/,
    );
  });

  it('first connect creates the calendar, stores the credentials and queues the upcoming tasks', async () => {
    const user = await signIn();
    const past = await manualTask(user, '2027-03-01');
    const upcoming = await manualTask(user, '2027-05-01');
    const doneUpcoming = await manualTask(user, '2027-04-12');
    await call(user, 'PATCH', `/api/tasks/${doneUpcoming}`, { completed: true }); // shows with a ✓
    fake.calendars.clear();

    const res = await connectFlow(user);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('http://localhost:5173/settings?calendar=connected');
    expect(await db.selectFrom('calendar_credentials').selectAll().execute()).toEqual([
      {
        user_id: user.id,
        refresh_token: 'r-1',
        access_token: 'a-1',
        expires_at: IN_AN_HOUR,
        calendar_id: 'cal-new-1', // created: there was none
        disconnected_reason: null,
      },
    ]);
    expect(await queuedIds()).toEqual([upcoming, doneUpcoming].sort());
    expect(await queuedIds()).not.toContain(past);
    expect((await call(user, 'GET', '/api/calendar')).json()).toEqual({
      available: true,
      status: 'connected',
      pending: 2,
    });

    await sync();
    expect(fake.log.upserts.map((u) => u.token)).toEqual(['a-1', 'a-1']);
    expect((await call(user, 'GET', '/api/calendar')).json().pending).toBe(0);
  });

  it('reconnecting to the same calendar keeps the event ids; a new calendar clears them', async () => {
    const user = await signIn();
    await connect(user, {
      refresh_token: null,
      access_token: null,
      expires_at: null,
      disconnected_reason: 'revoked',
    });
    const id = await manualTask(user);
    await db.updateTable('tasks').set({ google_calendar_event_id: 'evt-1' }).execute();

    await connectFlow(user);
    expect((await tasksOf(user.id))[0]!.google_calendar_event_id).toBe('evt-1');
    expect(
      await db
        .selectFrom('calendar_credentials')
        .select(['calendar_id', 'disconnected_reason'])
        .execute(),
    ).toEqual([{ calendar_id: 'cal-1', disconnected_reason: null }]);
    expect(await queued()).toMatchObject([{ task_id: id, event_id: 'evt-1' }]);

    // The user deleted the calendar in Google: a new one, and the old ids are forgotten.
    fake.calendars.delete('cal-1');
    await connectFlow(user);
    const [credentials] = await db
      .selectFrom('calendar_credentials')
      .select('calendar_id')
      .execute();
    expect(credentials!.calendar_id).not.toBe('cal-1');
    expect((await tasksOf(user.id))[0]!.google_calendar_event_id).toBeNull();
    expect(await queued()).toMatchObject([{ task_id: id, event_id: null }]);
  });

  it('a cancel, a foreign or missing state, or a rejected code stores nothing', async () => {
    const user = await signIn();
    const other = await signIn('b@example.com');
    const settings = (error: string) => `http://localhost:5173/settings?calendar_error=${error}`;

    expect((await connectFlow(user, { error: 'access_denied' })).headers.location).toBe(
      settings('access_denied'),
    );
    expect((await connectFlow(user, { error: 'server_error' })).headers.location).toBe(
      settings('connect_failed'),
    );
    expect((await connectFlow(user, { code: 'code-1', state: 'forged' })).headers.location).toBe(
      settings('state_mismatch'),
    );
    expect((await connectFlow(user, { code: 'bad' })).headers.location).toBe(
      settings('google_rejected_code'),
    );
    const noCookie = await call(user, 'GET', '/api/calendar/callback?code=code-1&state=x');
    expect(noCookie.headers.location).toBe(settings('state_mismatch'));

    // A flow started by one user can't be finished by another.
    const start = await call(user, 'GET', '/api/calendar/connect');
    const state = new URL(start.headers.location as string).searchParams.get('state')!;
    const hijack = await app.inject({
      method: 'GET',
      url: `/api/calendar/callback?code=code-1&state=${state}`,
      cookies: {
        ...other.cookies,
        samwise_calendar_oauth: cookieFrom(start, 'samwise_calendar_oauth')!.value,
      },
    });
    expect(hijack.headers.location).toBe(settings('state_mismatch'));

    expect(await db.selectFrom('calendar_credentials').selectAll().execute()).toEqual([]);
  });

  it('reports each status, and needs a signed-in user and a configured Google client', async () => {
    const user = await signIn();
    const status = async () => (await call(user, 'GET', '/api/calendar')).json().status;
    expect(await status()).toBe('not_connected');
    await connect(user, { disconnected_reason: 'calendar_deleted' });
    expect(await status()).toBe('calendar_deleted');
    await db.updateTable('calendar_credentials').set({ disconnected_reason: null }).execute();
    expect(await status()).toBe('connected');

    expect((await app.inject({ method: 'GET', url: '/api/calendar' })).statusCode).toBe(401);

    const bare = buildTestApp({ db, now: () => NOW });
    const res = await bare.inject({ method: 'GET', url: '/api/calendar', cookies: user.cookies });
    expect(res.json().available).toBe(false);
    const start = await bare.inject({
      method: 'GET',
      url: '/api/calendar/connect',
      cookies: user.cookies,
    });
    expect([start.statusCode, start.json()]).toEqual([503, { error: 'calendar_not_configured' }]);
  });
});

// --- Disconnecting --------------------------------------------------------------------------

describe('disconnecting Google Calendar', () => {
  async function connectedUserWithTask() {
    const user = await signIn();
    await connect(user);
    const id = await manualTask(user);
    await db.updateTable('tasks').set({ google_calendar_event_id: 'evt-1' }).execute();
    return { user, id };
  }
  const forgotten = async (userId: string) => {
    expect(await db.selectFrom('calendar_credentials').selectAll().execute()).toEqual([]);
    expect(await queued()).toEqual([]);
    expect((await tasksOf(userId)).map((t) => t.google_calendar_event_id)).toEqual([null]);
  };

  it('deletes the calendar, revokes access, then forgets the connection', async () => {
    const { user } = await connectedUserWithTask();
    const res = await call(user, 'POST', '/api/calendar/disconnect');
    expect(res.json()).toEqual({ calendar_deleted: true });
    expect(fake.calendars.has('cal-1')).toBe(false);
    expect(fake.log.revoked).toEqual(['r-1']);
    await forgotten(user.id);
    expect((await call(user, 'GET', '/api/calendar')).json().status).toBe('not_connected');
  });

  it('a revoked connection is forgotten; its calendar stays for the user to delete', async () => {
    const user = await signIn();
    await connect(user, { refresh_token: null, disconnected_reason: 'revoked' });
    expect(await disconnectCalendar(db, google, user.id)).toEqual({ calendarDeleted: false });
    expect(fake.calendars.has('cal-1')).toBe(true);
    expect(fake.log.refreshed).toBe(0);
  });

  it('access removed in Google meanwhile still disconnects', async () => {
    const { user } = await connectedUserWithTask();
    fake.google.refreshAccessToken = () => Promise.reject(new InvalidGrantError('invalid_grant'));
    expect(await disconnectCalendar(db, google, user.id)).toEqual({ calendarDeleted: false });
    expect(fake.log.revoked).toEqual([]);
    await forgotten(user.id);
  });

  it('a failed calendar delete, or another token error, keeps the connection so the user can retry', async () => {
    const { user } = await connectedUserWithTask();
    fake.google.deleteCalendar = () =>
      Promise.reject(new GoogleApiError('calendar delete failed: 500', 500));
    const res = await call(user, 'POST', '/api/calendar/disconnect');
    expect([res.statusCode, res.json()]).toEqual([502, { error: 'disconnect_failed' }]);

    fake.google.refreshAccessToken = () => Promise.reject(new Error('token refresh failed: 503'));
    await expect(disconnectCalendar(db, google, user.id)).rejects.toThrow('503');

    expect(await db.selectFrom('calendar_credentials').select('user_id').execute()).toHaveLength(1);
    expect((await tasksOf(user.id))[0]!.google_calendar_event_id).toBe('evt-1');
    expect(await queued()).toHaveLength(1);
  });

  it('a failed revoke after deleting the calendar still disconnects', async () => {
    const { user } = await connectedUserWithTask();
    fake.google.revokeToken = () => Promise.reject(new Error('token revoke failed: 503'));
    expect(await disconnectCalendar(db, google, user.id)).toEqual({ calendarDeleted: true });
    await forgotten(user.id);
  });

  it('disconnecting without a connection does nothing', async () => {
    const user = await signIn();
    expect((await call(user, 'POST', '/api/calendar/disconnect')).json()).toEqual({
      calendar_deleted: false,
    });
    expect(fake.log.refreshed).toBe(0);
  });
});
