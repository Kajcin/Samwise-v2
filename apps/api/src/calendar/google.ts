// Google OAuth and Calendar API calls for the calendar sync. Port of the old Edge
// Functions' _shared/google.ts.
// Everything goes to the dedicated "Samwise" calendar (scope calendar.app.created);
// nothing here ever touches the user's primary calendar.
import { codeChallenge } from '../auth/google.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';

/** Lets Samwise create its own calendars and manage their events, nothing else. */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

/** The app's languages (user_preferences.language). */
export type Language = 'en' | 'cs';

export interface EventTask {
  /**
   * The Samwise task's id. When set, a new event gets an id derived from it, so
   * syncing the same task twice (retries, two workers) can't duplicate it.
   */
  task_id?: string;
  due_date: string;
  /** A task due during a period (a yearly rule's month) ends on this day; absent for one-day tasks. */
  due_until?: string | null;
  task_type: string;
  completed_at?: string | null;
  google_calendar_event_id: string | null;
  /** Plant name for generated tasks; null/absent for manual tasks. */
  plant_name?: string | null;
  /** How many plants of it the task covers; shown as "(2×)" when more than one. */
  plant_count?: number;
  /** Human-readable places, one line per bed, e.g. "Herbs: row 1 col 2". */
  location?: string | null;
  /** Language of the event title; English if absent. */
  language?: Language;
}

export interface Tokens {
  refresh_token: string;
  access_token: string;
  expires_at: Date;
}

export interface AccessToken {
  access_token: string;
  expires_at: Date;
}

/** Google rejected the refresh token (revoked, expired, or the user removed app access). */
export class InvalidGrantError extends Error {
  override name = 'InvalidGrantError';
}

/** A Google API call failed; `status` is the HTTP status (401 = access token rejected). */
export class GoogleApiError extends Error {
  override name = 'GoogleApiError';
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The Samwise calendar no longer exists (the user deleted it in Google Calendar). */
export class CalendarGoneError extends Error {
  override name = 'CalendarGoneError';
}

// Same as the app's taskTypes.* texts in apps/web/src/i18n/{en,cs}.json (events.test.ts checks).
export const TASK_LABELS: Record<Language, Record<string, string>> = {
  en: {
    seed_start: 'Seed start',
    transplant: 'Transplant',
    prune: 'Prune',
    fertilize: 'Fertilize',
    harvest: 'Harvest',
    divide: 'Divide',
    mulch: 'Mulch',
    winter_protection: 'Winter protection',
    cut_back: 'Cut back',
    deadhead: 'Deadhead',
  },
  cs: {
    seed_start: 'Výsev',
    transplant: 'Přesazení',
    prune: 'Zastřihávání',
    fertilize: 'Hnojení',
    harvest: 'Sklizeň',
    divide: 'Dělení trsů',
    mulch: 'Mulčování',
    winter_protection: 'Zimní ochrana',
    cut_back: 'Seříznutí',
    deadhead: 'Odstraňování odkvětů',
  },
};

/** 404 or 410: the resource doesn't exist (any more). */
function isGone(response: Response): boolean {
  return response.status === 404 || response.status === 410;
}

async function failure(what: string, response: Response): Promise<GoogleApiError> {
  return new GoogleApiError(
    `${what} failed: ${response.status} ${await response.text()}`,
    response.status,
  );
}

function addOneDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function expiresAt(expiresInSeconds: number): Date {
  return new Date(Date.now() + expiresInSeconds * 1000);
}

function authHeaders(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
}

function postForm(url: string, params: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
}

// --- OAuth -------------------------------------------------------------------

/** Where to send the browser to grant calendar access (code flow with PKCE). */
export function authorizationUrl(
  config: GoogleOAuthConfig & { redirectUri: string },
  state: string,
  codeVerifier: string,
  loginHint?: string,
): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    access_type: 'offline', // we need a refresh token for background sync
    prompt: 'consent', // Google only returns a refresh token on consent, so ask every time
    scope: CALENDAR_SCOPE,
    state,
    code_challenge: codeChallenge(codeVerifier),
    code_challenge_method: 'S256',
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  return `${AUTH_URL}?${params}`;
}

export async function exchangeCodeForTokens(
  code: string,
  codeVerifier: string,
  config: GoogleOAuthConfig & { redirectUri: string },
): Promise<Tokens> {
  const response = await postForm(TOKEN_URL, {
    code,
    code_verifier: codeVerifier,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  });
  if (!response.ok) throw await failure('code exchange', response);
  const json = (await response.json()) as {
    refresh_token?: string;
    access_token: string;
    expires_in: number;
  };
  // Google only returns a refresh token with access_type=offline (and on re-consent, prompt=consent).
  if (!json.refresh_token) throw new Error('code exchange returned no refresh token');
  return {
    refresh_token: json.refresh_token,
    access_token: json.access_token,
    expires_at: expiresAt(json.expires_in),
  };
}

export async function refreshAccessToken(
  refreshToken: string,
  config: GoogleOAuthConfig,
): Promise<AccessToken> {
  const response = await postForm(TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'refresh_token',
  });
  if (!response.ok) {
    const text = await response.text();
    if (text.includes('invalid_grant')) throw new InvalidGrantError(text);
    throw new Error(`token refresh failed: ${response.status} ${text}`);
  }
  const json = (await response.json()) as { access_token: string; expires_in: number };
  return { access_token: json.access_token, expires_at: expiresAt(json.expires_in) };
}

/** Revokes the token (and with it the user's grant). An already-invalid token counts as revoked. */
export async function revokeToken(token: string): Promise<void> {
  const response = await postForm(REVOKE_URL, { token });
  if (response.ok) return;
  const text = await response.text();
  if (response.status === 400 && text.includes('invalid_token')) return;
  throw new Error(`token revoke failed: ${response.status} ${text}`);
}

// --- Calendar ------------------------------------------------------------------

function calendarUrl(calendarId: string): string {
  return `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`;
}

/**
 * Returns the stored calendar's id if it still exists; creates a new "Samwise"
 * calendar only when there is none or Google says it's gone (never on other errors,
 * which would leave the user with duplicate calendars).
 */
export async function ensureSamwiseCalendar(
  accessToken: string,
  existingCalendarId: string | null,
): Promise<string> {
  if (existingCalendarId) {
    const existing = await fetch(calendarUrl(existingCalendarId), {
      headers: authHeaders(accessToken),
    });
    if (existing.ok) return existingCalendarId;
    if (!isGone(existing)) throw await failure('calendar lookup', existing);
  }
  const created = await fetch(`${CALENDAR_API}/calendars`, {
    method: 'POST',
    headers: authHeaders(accessToken),
    body: JSON.stringify({ summary: 'Samwise', description: 'Garden care tasks from Samwise' }),
  });
  if (!created.ok) throw await failure('calendar create', created);
  return ((await created.json()) as { id: string }).id;
}

/** Deletes the Samwise calendar; an already-deleted calendar counts as deleted. */
export async function deleteCalendar(accessToken: string, calendarId: string): Promise<void> {
  const response = await fetch(calendarUrl(calendarId), {
    method: 'DELETE',
    headers: authHeaders(accessToken),
  });
  if (!response.ok && !isGone(response)) throw await failure('calendar delete', response);
}

// --- Events ----------------------------------------------------------------------

/** The Google Calendar event for a task: a free (non-blocking) all-day event. */
export function eventBody(task: EventTask) {
  const label = TASK_LABELS[task.language ?? 'en'][task.task_type] ?? task.task_type;
  const plant =
    task.plant_name && (task.plant_count ?? 0) > 1
      ? `${task.plant_name} (${task.plant_count}×)`
      : task.plant_name;
  const title = plant ? `${label} — ${plant}` : label;
  return {
    summary: task.completed_at ? `✓ ${title}` : title,
    description: task.location ?? undefined,
    start: { date: task.due_date },
    // All-day events use an exclusive end date; a month-long task spans its month.
    end: { date: addOneDay(task.due_until ?? task.due_date) },
    transparency: 'transparent', // don't show garden chores as "busy"
    status: 'confirmed', // revives an event the user deleted in Google (deleted = "cancelled")
  };
}

/**
 * Google event ids allow only the characters a-v and 0-9 (base32hex); a UUID
 * without dashes is lowercase hex, which fits.
 */
export function eventIdForTask(taskId: string): string {
  return taskId.replaceAll('-', '').toLowerCase();
}

/** Creates or updates the task's event on the Samwise calendar; returns the event id. */
export async function upsertEvent(
  accessToken: string,
  calendarId: string,
  task: EventTask,
): Promise<string> {
  const events = `${calendarUrl(calendarId)}/events`;
  const body = eventBody(task);
  const patch = (eventId: string) =>
    fetch(`${events}/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      headers: authHeaders(accessToken),
      body: JSON.stringify(body),
    });
  const idOf = async (response: Response) => ((await response.json()) as { id: string }).id;

  if (task.google_calendar_event_id) {
    const updated = await patch(task.google_calendar_event_id);
    if (updated.ok) return idOf(updated);
    // The event (or the whole calendar) is gone: create it again below, which tells the two apart.
    if (!isGone(updated)) throw await failure('event update', updated);
  }

  const eventId = task.task_id ? eventIdForTask(task.task_id) : undefined;
  const created = await fetch(events, {
    method: 'POST',
    headers: authHeaders(accessToken),
    body: JSON.stringify(eventId ? { ...body, id: eventId } : body),
  });
  if (created.ok) return idOf(created);
  if (isGone(created)) throw new CalendarGoneError(calendarId);
  if (created.status === 409 && eventId) {
    // The event already exists: created by a concurrent sync, or a copy deleted in
    // Google (Google keeps those, cancelled). Update it, which also revives it.
    const updated = await patch(eventId);
    if (updated.ok) return idOf(updated);
    throw await failure('event update', updated);
  }
  throw await failure('event create', created);
}

/** Deletes a task's event; an already-deleted event counts as deleted. */
export async function deleteEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<void> {
  const response = await fetch(`${calendarUrl(calendarId)}/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    headers: authHeaders(accessToken),
  });
  if (!response.ok && !isGone(response)) throw await failure('event delete', response);
}

// --- Together ----------------------------------------------------------------------

/** Everything the calendar sync asks Google; tests replace it with an in-memory fake. */
export interface CalendarGoogle {
  authorizationUrl(state: string, codeVerifier: string, loginHint?: string): string;
  exchangeCode(code: string, codeVerifier: string): Promise<Tokens>;
  refreshAccessToken(refreshToken: string): Promise<AccessToken>;
  revokeToken(token: string): Promise<void>;
  ensureCalendar(accessToken: string, existingCalendarId: string | null): Promise<string>;
  deleteCalendar(accessToken: string, calendarId: string): Promise<void>;
  upsertEvent(accessToken: string, calendarId: string, task: EventTask): Promise<string>;
  deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<void>;
}

export function createCalendarGoogle(
  config: GoogleOAuthConfig & { redirectUri: string },
): CalendarGoogle {
  return {
    authorizationUrl: (state, codeVerifier, loginHint) =>
      authorizationUrl(config, state, codeVerifier, loginHint),
    exchangeCode: (code, codeVerifier) => exchangeCodeForTokens(code, codeVerifier, config),
    refreshAccessToken: (refreshToken) => refreshAccessToken(refreshToken, config),
    revokeToken,
    ensureCalendar: ensureSamwiseCalendar,
    deleteCalendar,
    upsertEvent,
    deleteEvent,
  };
}
