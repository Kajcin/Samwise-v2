import { sql } from 'kysely';
import type { SignInError } from '@samwise/shared';
import type { Db } from '../db/index.js';
import type { GoogleIdentity } from './google.js';
import type { SessionUser } from './sessions.js';

export type GoogleAccountResult = { user: SessionUser } | { error: SignInError };

/**
 * The account a Google sign-in belongs to:
 * 1. the account already linked to this Google account;
 * 2. otherwise an unlinked account with the same (verified) email, which gets linked.
 *    This is how imported accounts are claimed on their first Google sign-in;
 * 3. otherwise a new account, if SIGNUP_ALLOWED_EMAILS allows it.
 */
export async function findOrCreateGoogleAccount(
  db: Db,
  identity: GoogleIdentity,
  allowedEmails: readonly string[],
): Promise<GoogleAccountResult> {
  const linked = await db
    .selectFrom('users')
    .select(['id', 'email'])
    .where('google_sub', '=', identity.sub)
    .executeTakeFirst();
  if (linked) return { user: linked };

  if (!identity.emailVerified) return { error: 'email_unverified' };

  const sameEmail = await db
    .selectFrom('users')
    .select(['id', 'email', 'google_sub'])
    .where(sql<string>`lower(email)`, '=', identity.email.toLowerCase())
    .executeTakeFirst();
  if (sameEmail) {
    if (sameEmail.google_sub !== null) return { error: 'account_conflict' };
    await db
      .updateTable('users')
      .set({ google_sub: identity.sub })
      .where('id', '=', sameEmail.id)
      .execute();
    return { user: { id: sameEmail.id, email: sameEmail.email } };
  }

  if (allowedEmails.length > 0 && !allowedEmails.includes(identity.email.toLowerCase())) {
    return { error: 'not_allowed' };
  }
  const created = await db
    .insertInto('users')
    .values({ email: identity.email, google_sub: identity.sub })
    .returning(['id', 'email'])
    .executeTakeFirstOrThrow();
  return { user: created };
}

/** The account with this email (any case) for the development password login, if there is one. */
export async function findPasswordAccount(db: Db, email: string) {
  return db
    .selectFrom('users')
    .select(['id', 'email', 'password_hash'])
    .where(sql<string>`lower(email)`, '=', email.toLowerCase())
    .executeTakeFirst();
}
