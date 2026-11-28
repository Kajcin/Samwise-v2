import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { GoogleIdentity, GoogleSignIn } from '../src/auth/google.js';
import { GoogleSignInError } from '../src/auth/google.js';
import { SESSION_COOKIE } from '../src/auth/sessions.js';
import { createTestDb } from './db.js';
import {
  APP_ORIGIN,
  buildTestApp,
  cookieFrom,
  createUser,
  resetUserData,
  testConfig,
} from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());
beforeEach(() => resetUserData(db));

const DAY = 24 * 60 * 60 * 1000;

/** A settable clock. */
function clock(start = new Date('2027-04-01T08:00:00Z')) {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

async function signInWithPassword(app: ReturnType<typeof buildTestApp>, email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/password',
    payload: { email, password: 'right' },
  });
  expect(res.statusCode).toBe(200);
  return cookieFrom(res, SESSION_COOKIE)!.value;
}

describe('GET /api/me', () => {
  it('is 401 without a session', async () => {
    const res = await buildTestApp({ db }).inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });

  it('is 401 with an unknown session token, and clears the cookie', async () => {
    const res = await buildTestApp({ db }).inject({
      method: 'GET',
      url: '/api/me',
      cookies: { [SESSION_COOKIE]: 'made-up' },
    });
    expect(res.statusCode).toBe(401);
    expect(cookieFrom(res, SESSION_COOKIE)?.value).toBe('');
  });
});

describe('password login', () => {
  it('starts a session that /api/me recognizes', async () => {
    const user = await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const app = buildTestApp({ db });

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: { email: 'dev@samwise.local', password: 'right' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: user.id, email: 'dev@samwise.local' });
    const cookie = cookieFrom(res, SESSION_COOKIE)!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      cookies: { [SESSION_COOKIE]: cookie.value },
    });
    expect(me.json()).toEqual({ id: user.id, email: 'dev@samwise.local' });
  });

  it('ignores the case of the email', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const token = await signInWithPassword(buildTestApp({ db }), 'Dev@Samwise.Local');
    expect(token).toBeTruthy();
  });

  it('refuses a wrong password, an unknown email and an account without a password', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    await createUser(db, { email: 'google-only@example.com', google_sub: 'g-1' });
    const app = buildTestApp({ db });
    for (const payload of [
      { email: 'dev@samwise.local', password: 'wrong' },
      { email: 'nobody@samwise.local', password: 'right' },
      { email: 'google-only@example.com', password: 'anything' },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/password', payload });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'wrong_email_or_password' });
      expect(cookieFrom(res, SESSION_COOKIE)).toBeUndefined();
    }
  });

  it('rejects a malformed request', async () => {
    const res = await buildTestApp({ db }).inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: { email: 'dev@samwise.local' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_request' });
  });

  it("doesn't exist when PASSWORD_LOGIN is off", async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const app = buildTestApp({ db, config: testConfig({ PASSWORD_LOGIN: 'false' }) });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: { email: 'dev@samwise.local', password: 'right' },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('sessions', () => {
  it('stores only a hash of the token', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const token = await signInWithPassword(buildTestApp({ db }), 'dev@samwise.local');
    const rows = await db.selectFrom('sessions').select('id').execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toContain(token);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('end on logout', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const app = buildTestApp({ db });
    const token = await signInWithPassword(app, 'dev@samwise.local');

    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { [SESSION_COOKIE]: token },
    });
    expect(out.statusCode).toBe(204);
    expect(cookieFrom(out, SESSION_COOKIE)?.value).toBe('');
    expect(await db.selectFrom('sessions').selectAll().execute()).toEqual([]);

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      cookies: { [SESSION_COOKIE]: token },
    });
    expect(me.statusCode).toBe(401);
  });

  it('expire after 30 days without use, and the expired row goes', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const time = clock();
    const app = buildTestApp({ db, now: time.now });
    const token = await signInWithPassword(app, 'dev@samwise.local');

    time.advance(30 * DAY + 1000);
    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      cookies: { [SESSION_COOKIE]: token },
    });
    expect(me.statusCode).toBe(401);
    expect(await db.selectFrom('sessions').selectAll().execute()).toEqual([]);
  });

  it('renew to 30 days when used with less than 15 days left', async () => {
    await createUser(db, { email: 'dev@samwise.local', password: 'right' });
    const time = clock();
    const app = buildTestApp({ db, now: time.now });
    const token = await signInWithPassword(app, 'dev@samwise.local');
    const me = (cookies: Record<string, string>) =>
      app.inject({ method: 'GET', url: '/api/me', cookies });

    time.advance(10 * DAY); // 20 days left: no renewal
    const early = await me({ [SESSION_COOKIE]: token });
    expect(early.statusCode).toBe(200);
    expect(cookieFrom(early, SESSION_COOKIE)).toBeUndefined();

    time.advance(10 * DAY); // 10 days left: renewed
    const late = await me({ [SESSION_COOKIE]: token });
    expect(late.statusCode).toBe(200);
    const renewed = cookieFrom(late, SESSION_COOKIE)!;
    expect(renewed.value).toBe(token);
    const expected = new Date(time.now().getTime() + 30 * DAY);
    expect(renewed.expires).toEqual(new Date(Math.floor(expected.getTime() / 1000) * 1000));
    const row = await db.selectFrom('sessions').select('expires_at').executeTakeFirstOrThrow();
    expect(row.expires_at).toEqual(expected);

    time.advance(25 * DAY); // past the original expiry, within the renewed one
    expect((await me({ [SESSION_COOKIE]: token })).statusCode).toBe(200);
  });
});

describe('origin check', () => {
  it('refuses a state-changing request from another origin', async () => {
    const res = await buildTestApp({ db }).inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
  });

  it('allows the web app origin, and requests without an Origin header', async () => {
    const app = buildTestApp({ db });
    const fromApp = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: APP_ORIGIN },
    });
    expect(fromApp.statusCode).toBe(204);
    const noOrigin = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(noOrigin.statusCode).toBe(204);
  });
});

// --- Google sign-in ---------------------------------------------------------------------

/** A fake Google: codes map to identities; records the code verifier it was given. */
function fakeGoogle(identities: Record<string, GoogleIdentity>) {
  const calls: { code: string; codeVerifier: string }[] = [];
  const google: GoogleSignIn = {
    authorizationUrl: (state, codeVerifier) =>
      `https://accounts.google.test/auth?state=${state}&verifier=${codeVerifier}`,
    exchangeCode: async (code, codeVerifier) => {
      calls.push({ code, codeVerifier });
      const identity = identities[code];
      if (!identity) throw new GoogleSignInError('bad code');
      return identity;
    },
  };
  return { google, calls };
}

const GARDENER: GoogleIdentity = { sub: 'g-123', email: 'Gardener@Gmail.com', emailVerified: true };

/** Starts the sign-in, then comes back from "Google" with `code`. */
async function googleSignIn(app: ReturnType<typeof buildTestApp>, code: string) {
  const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
  expect(start.statusCode).toBe(302);
  const location = new URL(start.headers.location as string);
  const state = location.searchParams.get('state')!;
  const verifier = location.searchParams.get('verifier')!;
  const oauthCookie = cookieFrom(start, 'samwise_oauth')!;
  const callback = await app.inject({
    method: 'GET',
    url: `/api/auth/google/callback?code=${code}&state=${state}`,
    cookies: { samwise_oauth: oauthCookie.value },
  });
  return { start, callback, verifier, oauthCookie };
}

describe('Google sign-in', () => {
  it('is 503 when Google isn’t configured', async () => {
    const res = await buildTestApp({ db, google: null }).inject({
      method: 'GET',
      url: '/api/auth/google',
    });
    expect(res.statusCode).toBe(503);
  });

  it('sends the browser to Google with a state kept in a signed, short-lived cookie', async () => {
    const { google } = fakeGoogle({});
    const res = await buildTestApp({ db, google }).inject({
      method: 'GET',
      url: '/api/auth/google',
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/accounts\.google\.test\/auth\?state=/);
    const cookie = cookieFrom(res, 'samwise_oauth')!;
    expect(cookie).toMatchObject({ httpOnly: true, path: '/api/auth/google', maxAge: 600 });
    // Signed (value.signature), so a changed state is rejected; see the "doesn't match" test.
    expect(cookie.value).toMatch(/^\{"state":".+","codeVerifier":".+"\}\.[\w+/-]+$/);
  });

  it('creates an account for a new Google user and signs them in', async () => {
    const { google, calls } = fakeGoogle({ c1: GARDENER });
    const app = buildTestApp({ db, google });
    const { callback, verifier } = await googleSignIn(app, 'c1');

    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe(`${APP_ORIGIN}/`);
    expect(calls).toEqual([{ code: 'c1', codeVerifier: verifier }]);
    const users = await db.selectFrom('users').select(['email', 'google_sub']).execute();
    expect(users).toEqual([{ email: 'Gardener@Gmail.com', google_sub: 'g-123' }]);

    const token = cookieFrom(callback, SESSION_COOKIE)!.value;
    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      cookies: { [SESSION_COOKIE]: token },
    });
    expect(me.json()).toMatchObject({ email: 'Gardener@Gmail.com' });
  });

  it('signs a returning Google user in to the same account', async () => {
    const existing = await createUser(db, { email: 'gardener@gmail.com', google_sub: 'g-123' });
    const { google } = fakeGoogle({ c1: { ...GARDENER, email: 'renamed@gmail.com' } });
    const app = buildTestApp({ db, google });
    const { callback } = await googleSignIn(app, 'c1');

    expect(callback.headers.location).toBe(`${APP_ORIGIN}/`);
    const users = await db.selectFrom('users').select('id').execute();
    expect(users).toEqual([{ id: existing.id }]);
  });

  it('links an imported account with the same email on its first Google sign-in', async () => {
    const imported = await createUser(db, { email: 'gardener@gmail.com', password: 'old' });
    const { google } = fakeGoogle({ c1: GARDENER });
    const { callback } = await googleSignIn(buildTestApp({ db, google }), 'c1');

    expect(callback.headers.location).toBe(`${APP_ORIGIN}/`);
    const users = await db.selectFrom('users').select(['id', 'google_sub']).execute();
    expect(users).toEqual([{ id: imported.id, google_sub: 'g-123' }]);
  });

  it('refuses an unverified Google email', async () => {
    await createUser(db, { email: 'gardener@gmail.com', password: 'old' });
    const { google } = fakeGoogle({ c1: { ...GARDENER, emailVerified: false } });
    const { callback } = await googleSignIn(buildTestApp({ db, google }), 'c1');

    expect(callback.headers.location).toBe(`${APP_ORIGIN}/login?error=email_unverified`);
    expect(cookieFrom(callback, SESSION_COOKIE)).toBeUndefined();
    const linked = await db.selectFrom('users').select('google_sub').executeTakeFirstOrThrow();
    expect(linked.google_sub).toBeNull();
  });

  it('refuses an email already linked to another Google account', async () => {
    await createUser(db, { email: 'gardener@gmail.com', google_sub: 'g-other' });
    const { google } = fakeGoogle({ c1: GARDENER });
    const { callback } = await googleSignIn(buildTestApp({ db, google }), 'c1');
    expect(callback.headers.location).toBe(`${APP_ORIGIN}/login?error=account_conflict`);
  });

  it('limits new accounts to SIGNUP_ALLOWED_EMAILS, but still links existing ones', async () => {
    const config = testConfig({ SIGNUP_ALLOWED_EMAILS: 'friend@gmail.com, OWNER@gmail.com' });
    const { google } = fakeGoogle({
      stranger: { sub: 'g-1', email: 'stranger@gmail.com', emailVerified: true },
      owner: { sub: 'g-2', email: 'owner@gmail.com', emailVerified: true },
      imported: { sub: 'g-3', email: 'dev@samwise.local', emailVerified: true },
    });
    await createUser(db, { email: 'dev@samwise.local', password: 'x' });
    const app = buildTestApp({ db, google, config });

    const stranger = await googleSignIn(app, 'stranger');
    expect(stranger.callback.headers.location).toBe(`${APP_ORIGIN}/login?error=not_allowed`);
    const owner = await googleSignIn(app, 'owner');
    expect(owner.callback.headers.location).toBe(`${APP_ORIGIN}/`);
    const imported = await googleSignIn(app, 'imported');
    expect(imported.callback.headers.location).toBe(`${APP_ORIGIN}/`);

    const emails = await db.selectFrom('users').select('email').orderBy('email').execute();
    expect(emails.map((u) => u.email)).toEqual(['dev@samwise.local', 'owner@gmail.com']);
  });

  it('refuses a callback whose state doesn’t match, or without the state cookie', async () => {
    const { google, calls } = fakeGoogle({ c1: GARDENER });
    const app = buildTestApp({ db, google });
    const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
    const oauthCookie = cookieFrom(start, 'samwise_oauth')!.value;

    const wrongState = await app.inject({
      method: 'GET',
      url: '/api/auth/google/callback?code=c1&state=forged',
      cookies: { samwise_oauth: oauthCookie },
    });
    expect(wrongState.headers.location).toBe(`${APP_ORIGIN}/login?error=state`);

    const state = new URL(start.headers.location as string).searchParams.get('state');
    const noCookie = await app.inject({
      method: 'GET',
      url: `/api/auth/google/callback?code=c1&state=${state}`,
    });
    expect(noCookie.headers.location).toBe(`${APP_ORIGIN}/login?error=state`);

    const tampered = await app.inject({
      method: 'GET',
      url: `/api/auth/google/callback?code=c1&state=${state}`,
      cookies: { samwise_oauth: JSON.stringify({ state, codeVerifier: 'x' }) },
    });
    expect(tampered.headers.location).toBe(`${APP_ORIGIN}/login?error=state`);

    expect(calls).toEqual([]);
    expect(await db.selectFrom('users').selectAll().execute()).toEqual([]);
  });

  it('reports a cancelled sign-in or a failed code exchange as a Google error', async () => {
    const { google } = fakeGoogle({});
    const app = buildTestApp({ db, google });

    const failed = await googleSignIn(app, 'unknown-code');
    expect(failed.callback.headers.location).toBe(`${APP_ORIGIN}/login?error=google`);

    const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
    const state = new URL(start.headers.location as string).searchParams.get('state');
    const cancelled = await app.inject({
      method: 'GET',
      url: `/api/auth/google/callback?error=access_denied&state=${state}`,
      cookies: { samwise_oauth: cookieFrom(start, 'samwise_oauth')!.value },
    });
    expect(cancelled.headers.location).toBe(`${APP_ORIGIN}/login?error=google`);
  });

  it('clears the state cookie, so a callback can’t be replayed', async () => {
    const { google } = fakeGoogle({ c1: GARDENER });
    const { callback } = await googleSignIn(buildTestApp({ db, google }), 'c1');
    expect(cookieFrom(callback, 'samwise_oauth')?.value).toBe('');
  });
});
