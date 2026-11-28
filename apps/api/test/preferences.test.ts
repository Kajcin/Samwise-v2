// The language preference. Port of ../Samwise/supabase/tests/sql/0009_languages (its
// calendar part moves to phase 4).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());
beforeEach(() => resetUserData(db));

const NOW = new Date('2027-04-10T08:00:00Z');
const app = buildTestApp({ db, now: () => NOW });

type User = Awaited<ReturnType<typeof signedInUser>>;
const save = (user: User, payload: object) =>
  app.inject({ method: 'PUT', url: '/api/preferences', cookies: user.cookies, payload });
const read = async (user: User) =>
  (await app.inject({ method: 'GET', url: '/api/preferences', cookies: user.cookies })).json();

describe('language preference', () => {
  it('is unset at first, then saved and changed, and private to each user', async () => {
    const a = await signedInUser(db, 'a@example.com', NOW);
    const b = await signedInUser(db, 'b@example.com', NOW);
    expect(await read(a)).toEqual({ language: null });

    expect((await save(a, { language: 'cs' })).json()).toEqual({ language: 'cs' });
    expect((await save(a, { language: 'en' })).json()).toEqual({ language: 'en' });
    expect(await read(a)).toEqual({ language: 'en' });
    expect(await read(b)).toEqual({ language: null });
  });

  it('on first sign-in, remembers the browser language without overwriting a saved one', async () => {
    const user = await signedInUser(db, 'a@example.com', NOW);
    expect((await save(user, { language: 'cs', only_if_unset: true })).json()).toEqual({
      language: 'cs',
    });
    expect((await save(user, { language: 'en', only_if_unset: true })).json()).toEqual({
      language: 'cs',
    });
  });

  it('only English and Czech, and only signed in', async () => {
    const user = await signedInUser(db, 'a@example.com', NOW);
    expect((await save(user, { language: 'de' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/preferences' })).statusCode).toBe(401);
  });
});
