// Google OAuth and Calendar calls. Port of ../Samwise/supabase/functions/_shared/google.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  authorizationUrl,
  CalendarGoneError,
  deleteCalendar,
  deleteEvent,
  ensureSamwiseCalendar,
  eventBody,
  eventIdForTask,
  exchangeCodeForTokens,
  GoogleApiError,
  InvalidGrantError,
  refreshAccessToken,
  revokeToken,
  upsertEvent,
} from '../src/calendar/google.js';

type Call = { url: string; init?: RequestInit };

/** Replaces fetch with one that returns `responses` in order and records the calls. */
function stubFetch(responses: Response[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected fetch: ${String(input)}`);
    return Promise.resolve(next);
  });
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const empty = (status: number) => new Response(null, { status });
const body = (call: Call) => JSON.parse(call.init!.body as string);
const form = (call: Call) => new URLSearchParams(call.init!.body as string);

const config = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
  redirectUri: 'https://app/api/calendar/callback',
};
const task = { due_date: '2026-08-20', task_type: 'harvest', google_calendar_event_id: null };

describe('OAuth', () => {
  it('authorizationUrl asks for the app-created calendars only, offline, with PKCE', () => {
    const url = new URL(authorizationUrl(config, 'state-1', 'verifier-1', 'a@example.com'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const p = url.searchParams;
    expect(p.get('scope')).toBe('https://www.googleapis.com/auth/calendar.app.created');
    expect(p.get('access_type')).toBe('offline');
    expect(p.get('prompt')).toBe('consent');
    expect(p.get('redirect_uri')).toBe('https://app/api/calendar/callback');
    expect(p.get('state')).toBe('state-1');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(p.get('login_hint')).toBe('a@example.com');
  });

  it('exchangeCodeForTokens posts the code and verifier and returns tokens with expires_at', async () => {
    const calls = stubFetch([
      json({ refresh_token: 'r-1', access_token: 'a-1', expires_in: 3600 }),
    ]);
    const before = Date.now();
    const result = await exchangeCodeForTokens('auth-code-1', 'verifier-1', config);
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(form(calls[0]!).get('code')).toBe('auth-code-1');
    expect(form(calls[0]!).get('code_verifier')).toBe('verifier-1');
    expect(form(calls[0]!).get('grant_type')).toBe('authorization_code');
    expect(form(calls[0]!).get('redirect_uri')).toBe('https://app/api/calendar/callback');
    expect(result.refresh_token).toBe('r-1');
    expect(result.access_token).toBe('a-1');
    const expires = result.expires_at.getTime();
    expect(expires >= before + 3600_000 && expires <= Date.now() + 3600_000).toBe(true);
  });

  it('exchangeCodeForTokens fails clearly when Google returns no refresh token', async () => {
    stubFetch([json({ access_token: 'a-1', expires_in: 3600 })]);
    await expect(exchangeCodeForTokens('code', 'v', config)).rejects.toThrow('no refresh token');
  });

  it('exchangeCodeForTokens surfaces Google errors', async () => {
    stubFetch([json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)]);
    await expect(exchangeCodeForTokens('used-code', 'v', config)).rejects.toThrow(
      /^code exchange failed: 400 .*invalid_grant/,
    );
  });

  it('refreshAccessToken returns a fresh access token', async () => {
    const calls = stubFetch([json({ access_token: 'a-2', expires_in: 3599 })]);
    const result = await refreshAccessToken('r-1', config);
    expect(result.access_token).toBe('a-2');
    expect(form(calls[0]!).get('grant_type')).toBe('refresh_token');
  });

  it('refreshAccessToken throws InvalidGrantError when Google rejects the refresh token', async () => {
    stubFetch([json({ error: 'invalid_grant' }, 400)]);
    await expect(refreshAccessToken('bad', config)).rejects.toBeInstanceOf(InvalidGrantError);
  });

  it('refreshAccessToken throws a plain error for other failures', async () => {
    stubFetch([json({ error: 'internal_failure' }, 500)]);
    const error = await refreshAccessToken('r-1', config).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(InvalidGrantError);
  });

  it('revokeToken treats an already-invalid token as revoked', async () => {
    const calls = stubFetch([empty(200), json({ error: 'invalid_token' }, 400)]);
    await revokeToken('r-1');
    await revokeToken('r-already-revoked');
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/revoke');
    expect(form(calls[0]!).get('token')).toBe('r-1');
  });
});

describe('calendar', () => {
  it('ensureSamwiseCalendar reuses the stored calendar when it still exists', async () => {
    const calls = stubFetch([json({ id: 'cal-1' })]);
    expect(await ensureSamwiseCalendar('tok', 'cal-1')).toBe('cal-1');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://www.googleapis.com/calendar/v3/calendars/cal-1');
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('ensureSamwiseCalendar creates a "Samwise" calendar when the stored one is gone', async () => {
    const calls = stubFetch([empty(404), json({ id: 'cal-new' })]);
    expect(await ensureSamwiseCalendar('tok', 'cal-old')).toBe('cal-new');
    expect(calls[1]!.url).toBe('https://www.googleapis.com/calendar/v3/calendars');
    expect(calls[1]!.init!.method).toBe('POST');
    expect(body(calls[1]!).summary).toBe('Samwise');
  });

  it('ensureSamwiseCalendar creates a calendar when none is stored', async () => {
    const calls = stubFetch([json({ id: 'cal-new' })]);
    expect(await ensureSamwiseCalendar('tok', null)).toBe('cal-new');
    expect(calls).toHaveLength(1);
  });

  it('ensureSamwiseCalendar does not create a duplicate when the check fails for another reason', async () => {
    const calls = stubFetch([empty(503)]);
    await expect(ensureSamwiseCalendar('tok', 'cal-1')).rejects.toThrow('503');
    expect(calls).toHaveLength(1);
  });

  it('deleteCalendar treats an already-deleted calendar as deleted, and reports other failures', async () => {
    const calls = stubFetch([empty(204), empty(404), empty(401)]);
    await deleteCalendar('tok', 'cal-1');
    await deleteCalendar('tok', 'cal-gone');
    await expect(deleteCalendar('tok', 'cal-1')).rejects.toThrow('401');
    expect(calls[0]!.init!.method).toBe('DELETE');
  });
});

describe('events', () => {
  it('eventBody makes a free all-day event titled with the task and plant', () => {
    const event = eventBody({
      ...task,
      plant_name: 'Tomato',
      location: 'Herbs: row 1 col 2',
      completed_at: null,
    });
    expect(event.summary).toBe('Harvest — Tomato');
    expect(event.description).toBe('Herbs: row 1 col 2');
    expect(event.start).toEqual({ date: '2026-08-20' });
    expect(event.end).toEqual({ date: '2026-08-21' }); // exclusive end date
    expect(event.transparency).toBe('transparent');
    expect(event.status).toBe('confirmed');
  });

  it('eventBody counts the plants a task covers, listing their places', () => {
    const location = 'okrasné bylinky: řádek 3, sloupec 2\nstinný záhonek: řádek 1, sloupec 1';
    const event = eventBody({
      ...task,
      plant_name: 'Plicník lékařský',
      plant_count: 2,
      language: 'cs',
      location,
    });
    expect(event.summary).toBe('Sklizeň — Plicník lékařský (2×)');
    expect(event.description).toBe(location);
    expect(eventBody({ ...task, plant_name: 'Tomato', plant_count: 1 }).summary).toBe(
      'Harvest — Tomato',
    );
  });

  it('eventBody titles events in the task’s language', () => {
    const event = eventBody({
      ...task,
      plant_name: 'Rajče',
      completed_at: '2026-08-20T10:00:00Z',
      language: 'cs',
    });
    expect(event.summary).toBe('✓ Sklizeň — Rajče');
  });

  it('eventBody spans the whole month for a month-long task', () => {
    const event = eventBody({
      ...task,
      task_type: 'cut_back',
      due_date: '2027-07-01',
      due_until: '2027-07-31',
      language: 'cs',
    });
    expect(event.summary).toBe('Seříznutí');
    expect(event.start).toEqual({ date: '2027-07-01' });
    expect(event.end).toEqual({ date: '2027-08-01' }); // exclusive: through 31 July
  });

  it('eventBody marks completed tasks and handles month ends', () => {
    const event = eventBody({
      ...task,
      due_date: '2026-12-31',
      completed_at: '2026-12-31T10:00:00Z',
    });
    expect(event.summary).toBe('✓ Harvest');
    expect(event.end).toEqual({ date: '2027-01-01' });
  });

  it('upsertEvent POSTs a new event to the Samwise calendar, never primary', async () => {
    const calls = stubFetch([json({ id: 'evt-1' })]);
    expect(await upsertEvent('tok', 'cal-1', task)).toBe('evt-1');
    expect(calls[0]!.url).toBe('https://www.googleapis.com/calendar/v3/calendars/cal-1/events');
    expect(calls[0]!.init!.method).toBe('POST');
    expect(body(calls[0]!).start).toEqual({ date: '2026-08-20' });
  });

  it('upsertEvent PATCHes an existing event and revives it if it was deleted in Google', async () => {
    const calls = stubFetch([json({ id: 'evt-1' })]);
    await upsertEvent('tok', 'cal-1', { ...task, google_calendar_event_id: 'evt-1' });
    expect(calls[0]!.url).toBe(
      'https://www.googleapis.com/calendar/v3/calendars/cal-1/events/evt-1',
    );
    expect(calls[0]!.init!.method).toBe('PATCH');
    expect(body(calls[0]!).status).toBe('confirmed');
  });

  it('upsertEvent recreates an event that no longer exists', async () => {
    const calls = stubFetch([empty(410), json({ id: 'evt-2' })]);
    expect(await upsertEvent('tok', 'cal-1', { ...task, google_calendar_event_id: 'evt-1' })).toBe(
      'evt-2',
    );
    expect(calls[1]!.init!.method).toBe('POST');
  });

  const taskId = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';

  it('eventIdForTask turns a task id into a valid Google event id', () => {
    expect(eventIdForTask(taskId)).toBe('6f1c2a3b4d5e4f608a7b9c0d1e2f3a4b');
    expect(/^[a-v0-9]{5,1024}$/.test(eventIdForTask(taskId))).toBe(true);
  });

  it('upsertEvent creates the event under an id derived from the task', async () => {
    const calls = stubFetch([json({ id: eventIdForTask(taskId) })]);
    expect(await upsertEvent('tok', 'cal-1', { ...task, task_id: taskId })).toBe(
      eventIdForTask(taskId),
    );
    expect(calls[0]!.init!.method).toBe('POST');
    expect(body(calls[0]!).id).toBe(eventIdForTask(taskId));
  });

  it('upsertEvent updates instead of duplicating when the event already exists', async () => {
    const id = eventIdForTask(taskId);
    const calls = stubFetch([json({ error: { code: 409 } }, 409), json({ id })]);
    expect(await upsertEvent('tok', 'cal-1', { ...task, task_id: taskId })).toBe(id);
    expect(calls[1]!.url).toBe(
      `https://www.googleapis.com/calendar/v3/calendars/cal-1/events/${id}`,
    );
    expect(calls[1]!.init!.method).toBe('PATCH');
    expect(body(calls[1]!).status).toBe('confirmed');
  });

  it('upsertEvent reports a rejected access token as a GoogleApiError with status 401', async () => {
    stubFetch([json({ error: { code: 401 } }, 401)]);
    const error = await upsertEvent('tok', 'cal-1', task).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GoogleApiError);
    expect((error as GoogleApiError).status).toBe(401);
  });

  it('upsertEvent throws CalendarGoneError when the Samwise calendar was deleted', async () => {
    stubFetch([empty(404)]);
    await expect(upsertEvent('tok', 'cal-1', task)).rejects.toBeInstanceOf(CalendarGoneError);
  });

  it('upsertEvent reports other failures with the status', async () => {
    stubFetch([json({ error: { message: 'Rate Limit Exceeded' } }, 403)]);
    const error = await upsertEvent('tok', 'cal-1', task).catch((e: unknown) => e);
    expect((error as Error).message).toContain('403');
    expect(error).not.toBeInstanceOf(CalendarGoneError);
  });

  it('deleteEvent treats an already-deleted event as deleted, and reports other failures', async () => {
    const calls = stubFetch([empty(204), empty(410), empty(500)]);
    await deleteEvent('tok', 'cal-1', 'evt-1');
    await deleteEvent('tok', 'cal-1', 'evt-gone');
    await expect(deleteEvent('tok', 'cal-1', 'evt-1')).rejects.toThrow('500');
    expect(calls[0]!.url).toBe(
      'https://www.googleapis.com/calendar/v3/calendars/cal-1/events/evt-1',
    );
  });
});
