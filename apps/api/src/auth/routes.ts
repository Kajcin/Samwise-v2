import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorResponse, meResponse, passwordLoginBody, type SignInError } from '@samwise/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { findOrCreateGoogleAccount, findPasswordAccount } from './accounts.js';
import { GoogleSignInError, randomToken, type GoogleSignIn } from './google.js';
import { verifyPassword } from './passwords.js';
import {
  createSession,
  deleteSession,
  SESSION_COOKIE,
  validateSession,
  type SessionUser,
} from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user; set by `requireUser`, null on public routes. */
    user: SessionUser | null;
  }
}

export interface AuthDeps {
  db: Db;
  config: Config;
  /** Null when Google sign-in isn't configured. */
  google: GoogleSignIn | null;
  now: () => Date;
}

const OAUTH_COOKIE = 'samwise_oauth';
const OAUTH_COOKIE_PATH = '/api/auth/google';
const OAUTH_MAX_AGE_S = 10 * 60;

/**
 * Sign-in, sign-out and the current user, plus the `requireUser` pre-handler that every
 * route with user data uses.
 */
export function authRoutes(deps: AuthDeps) {
  const { db, config, google, now } = deps;
  const secure = config.NODE_ENV === 'production';

  function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date) {
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt,
    });
  }

  function clearSessionCookie(reply: FastifyReply) {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  async function startSession(reply: FastifyReply, userId: string) {
    const { token, expiresAt } = await createSession(db, userId, now());
    setSessionCookie(reply, token, expiresAt);
  }

  /** Pre-handler: 401 unless the request has a valid session; sets `request.user`. */
  async function requireUser(request: FastifyRequest, reply: FastifyReply) {
    const token = request.cookies[SESSION_COOKIE];
    const session = token ? await validateSession(db, token, now()) : null;
    if (!session) {
      if (token) clearSessionCookie(reply);
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (session.renewed && token) setSessionCookie(reply, token, session.expiresAt);
    request.user = session.user;
  }

  function signInFailed(reply: FastifyReply, error: SignInError) {
    return reply.redirect(`${config.APP_ORIGIN}/login?error=${error}`);
  }

  async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();

    api.get(
      '/api/me',
      {
        preHandler: requireUser,
        schema: { response: { 200: meResponse, 401: errorResponse } },
      },
      async (request) => request.user!,
    );

    api.post(
      '/api/auth/logout',
      { schema: { response: { 204: z.null() } } },
      async (request, reply) => {
        const token = request.cookies[SESSION_COOKIE];
        if (token) await deleteSession(db, token);
        clearSessionCookie(reply);
        return reply.code(204).send(null);
      },
    );

    // --- Google sign-in -------------------------------------------------------------------

    api.get('/api/auth/google', async (_request, reply) => {
      if (!google) return reply.code(503).send({ error: 'google_sign_in_not_configured' });
      const state = randomToken();
      const codeVerifier = randomToken();
      reply.setCookie(OAUTH_COOKIE, JSON.stringify({ state, codeVerifier }), {
        httpOnly: true,
        secure,
        sameSite: 'lax', // sent on Google's top-level redirect back to us
        path: OAUTH_COOKIE_PATH,
        maxAge: OAUTH_MAX_AGE_S,
        signed: true,
      });
      return reply.redirect(google.authorizationUrl(state, codeVerifier));
    });

    api.get(
      '/api/auth/google/callback',
      {
        schema: {
          querystring: z.object({
            code: z.string().optional(),
            state: z.string().optional(),
            error: z.string().optional(),
          }),
        },
      },
      async (request, reply) => {
        if (!google) return reply.code(503).send({ error: 'google_sign_in_not_configured' });

        const stored = readOAuthCookie(request);
        reply.clearCookie(OAUTH_COOKIE, { path: OAUTH_COOKIE_PATH });
        const { code, state, error } = request.query;
        if (error) return signInFailed(reply, 'google'); // e.g. the user pressed Cancel
        if (!stored || !state || state !== stored.state || !code) {
          return signInFailed(reply, 'state');
        }

        let identity;
        try {
          identity = await google.exchangeCode(code, stored.codeVerifier);
        } catch (err) {
          if (!(err instanceof GoogleSignInError)) throw err;
          request.log.warn({ err }, 'Google sign-in failed');
          return signInFailed(reply, 'google');
        }

        const result = await findOrCreateGoogleAccount(db, identity, config.SIGNUP_ALLOWED_EMAILS);
        if ('error' in result) return signInFailed(reply, result.error);
        await startSession(reply, result.user.id);
        return reply.redirect(`${config.APP_ORIGIN}/`);
      },
    );

    // --- Development password login ------------------------------------------------------

    if (config.PASSWORD_LOGIN) {
      api.post(
        '/api/auth/password',
        {
          schema: {
            body: passwordLoginBody,
            response: { 200: meResponse, 401: errorResponse },
          },
        },
        async (request, reply) => {
          const { email, password } = request.body;
          const account = await findPasswordAccount(db, email);
          const ok = await verifyPassword(account?.password_hash ?? null, password);
          if (!account || !ok) return reply.code(401).send({ error: 'wrong_email_or_password' });
          await startSession(reply, account.id);
          return { id: account.id, email: account.email };
        },
      );
    }
  }

  return { plugin, requireUser };
}

function readOAuthCookie(request: FastifyRequest): { state: string; codeVerifier: string } | null {
  const raw = request.cookies[OAUTH_COOKIE];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || unsigned.value === null) return null;
  try {
    const parsed = JSON.parse(unsigned.value) as { state?: unknown; codeVerifier?: unknown };
    if (typeof parsed.state !== 'string' || typeof parsed.codeVerifier !== 'string') return null;
    return { state: parsed.state, codeVerifier: parsed.codeVerifier };
  } catch {
    return null;
  }
}
