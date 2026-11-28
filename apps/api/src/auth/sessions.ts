import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/index.js';

export const SESSION_COOKIE = 'samwise_session';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A session lasts this long since it was last renewed. */
export const SESSION_LIFETIME_MS = 30 * DAY_MS;
/** Using a session with less than this left renews it to the full lifetime. */
const RENEW_WHEN_LEFT_MS = 15 * DAY_MS;

export interface SessionUser {
  id: string;
  email: string;
}

export interface ValidSession {
  user: SessionUser;
  expiresAt: Date;
  /** The expiry moved forward; the cookie must be sent again with the new expiry. */
  renewed: boolean;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Starts a session and returns the token for the cookie (never stored as is). */
export async function createSession(
  db: Db,
  userId: string,
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
  await db
    .insertInto('sessions')
    .values({ id: hashToken(token), user_id: userId, expires_at: expiresAt })
    .execute();
  return { token, expiresAt };
}

/** The session's user, or null when the token is unknown or expired (expired ones are deleted). */
export async function validateSession(
  db: Db,
  token: string,
  now: Date,
): Promise<ValidSession | null> {
  const id = hashToken(token);
  const row = await db
    .selectFrom('sessions')
    .innerJoin('users', 'users.id', 'sessions.user_id')
    .select(['users.id as userId', 'users.email', 'sessions.expires_at'])
    .where('sessions.id', '=', id)
    .executeTakeFirst();
  if (!row) return null;

  if (row.expires_at.getTime() <= now.getTime()) {
    await db.deleteFrom('sessions').where('id', '=', id).execute();
    return null;
  }

  const user = { id: row.userId, email: row.email };
  if (row.expires_at.getTime() - now.getTime() >= RENEW_WHEN_LEFT_MS) {
    return { user, expiresAt: row.expires_at, renewed: false };
  }
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
  await db.updateTable('sessions').set({ expires_at: expiresAt }).where('id', '=', id).execute();
  return { user, expiresAt, renewed: true };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.deleteFrom('sessions').where('id', '=', hashToken(token)).execute();
}
