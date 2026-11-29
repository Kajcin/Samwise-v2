import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  calendarStatus,
  disconnectCalendarResponse,
  type CalendarConnectError,
} from '@samwise/shared';
import { randomToken } from '../auth/google.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { DomainError } from '../errors.js';
import * as connection from './connection.js';
import type { CalendarGoogle } from './google.js';

const OAUTH_COOKIE = 'samwise_calendar_oauth';
const OAUTH_COOKIE_PATH = '/api/calendar';
const OAUTH_MAX_AGE_S = 10 * 60;

export interface CalendarDeps {
  db: Db;
  config: Config;
  /** Null when GOOGLE_CLIENT_ID/SECRET aren't set: the calendar can't be connected. */
  google: CalendarGoogle | null;
  now: () => Date;
}

/**
 * The Google Calendar connection. Connecting is a redirect to Google and back (like
 * sign-in, but asking for the calendar scope and a refresh token); the callback sends
 * the browser to Settings with the outcome.
 */
export function calendarRoutes(deps: CalendarDeps) {
  const { db, config, google, now } = deps;
  const secure = config.NODE_ENV === 'production';

  function backToSettings(reply: FastifyReply, error?: CalendarConnectError) {
    const query = error ? `calendar_error=${error}` : 'calendar=connected';
    return reply.redirect(`${config.APP_ORIGIN}/settings?${query}`);
  }

  function requireGoogle(): CalendarGoogle {
    if (!google) throw new DomainError(503, 'calendar_not_configured');
    return google;
  }

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    api.get('/api/calendar', { schema: { response: { 200: calendarStatus } } }, (request) =>
      connection.calendarStatus(db, userId(request), google !== null),
    );

    // Settings links here; the browser comes back to /callback.
    api.get('/api/calendar/connect', async (request, reply) => {
      const g = requireGoogle();
      const state = randomToken();
      const codeVerifier = randomToken();
      reply.setCookie(
        OAUTH_COOKIE,
        JSON.stringify({ state, codeVerifier, userId: userId(request) }),
        {
          httpOnly: true,
          secure,
          sameSite: 'lax', // sent on Google's top-level redirect back to us
          path: OAUTH_COOKIE_PATH,
          maxAge: OAUTH_MAX_AGE_S,
          signed: true,
        },
      );
      return reply.redirect(g.authorizationUrl(state, codeVerifier, request.user!.email));
    });

    api.get(
      '/api/calendar/callback',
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
        const g = requireGoogle();
        const stored = readOAuthCookie(request);
        reply.clearCookie(OAUTH_COOKIE, { path: OAUTH_COOKIE_PATH });
        const { code, state, error } = request.query;
        // The flow must be one this browser started, for the user signed in now.
        if (!stored || state !== stored.state || stored.userId !== userId(request)) {
          return backToSettings(reply, 'state_mismatch');
        }
        if (error) {
          const code = error === 'access_denied' ? 'access_denied' : 'connect_failed';
          return backToSettings(reply, code);
        }
        if (!code) return backToSettings(reply, 'state_mismatch');

        try {
          const result = await connection.connectCalendar(
            db,
            g,
            userId(request),
            code,
            stored.codeVerifier,
            now(),
          );
          request.log.info({ queued: result.queued }, 'calendar connected');
          return backToSettings(reply);
        } catch (err) {
          request.log.warn({ err }, 'calendar connect failed');
          // Google's answers stay in the log; the browser gets a code.
          const rejected = err instanceof Error && err.message.startsWith('code exchange');
          return backToSettings(reply, rejected ? 'google_rejected_code' : 'connect_failed');
        }
      },
    );

    api.post(
      '/api/calendar/disconnect',
      { schema: { response: { 200: disconnectCalendarResponse } } },
      async (request) => {
        const g = requireGoogle();
        try {
          const result = await connection.disconnectCalendar(db, g, userId(request), request.log);
          return { calendar_deleted: result.calendarDeleted };
        } catch (err) {
          request.log.warn({ err }, 'calendar disconnect failed');
          throw new DomainError(502, 'disconnect_failed');
        }
      },
    );
  };
}

function readOAuthCookie(
  request: FastifyRequest,
): { state: string; codeVerifier: string; userId: string } | null {
  const raw = request.cookies[OAUTH_COOKIE];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || unsigned.value === null) return null;
  try {
    const parsed = JSON.parse(unsigned.value) as Record<string, unknown>;
    const { state, codeVerifier, userId } = parsed;
    if (
      typeof state !== 'string' ||
      typeof codeVerifier !== 'string' ||
      typeof userId !== 'string'
    ) {
      return null;
    }
    return { state, codeVerifier, userId };
  } catch {
    return null;
  }
}
