import cookie from '@fastify/cookie';
import Fastify, {
  type FastifyError,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import type { HealthResponse } from '@samwise/shared';
import { authRoutes } from './auth/routes.js';
import type { CalendarGoogle } from './calendar/google.js';
import { calendarRoutes } from './calendar/routes.js';
import { catalogRoutes } from './catalog/routes.js';
import { cultivarRoutes } from './cultivars/routes.js';
import type { GoogleSignIn } from './auth/google.js';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import { DomainError } from './errors.js';
import { gardenRoutes } from './garden/routes.js';
import { perenualClient, type PerenualDeps } from './lookup/perenual.js';
import type { LookupDeps } from './lookup/plants.js';
import { lookupRoutes } from './lookup/routes.js';
import { wikimediaLookup } from './lookup/service.js';
import { DEFAULT_USER_AGENT } from './lookup/wikimedia.js';
import { photoRoutes } from './photos/routes.js';
import { diskPhotoStorage, type PhotoStorage } from './photos/storage.js';
import { preferenceRoutes } from './preferences/routes.js';
import { taskRoutes } from './tasks/routes.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Pre-handler for routes with user data: 401 without a valid session, else sets `request.user`. */
    requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export interface AppDeps {
  db: Db;
  config: Config;
  /** Google sign-in; null when GOOGLE_CLIENT_ID/SECRET aren't set. */
  google?: GoogleSignIn | null;
  /** Google Calendar; null when GOOGLE_CLIENT_ID/SECRET aren't set. */
  calendar?: CalendarGoogle | null;
  /** Wikipedia and Wikidata for the plant lookup; defaults to their public APIs. */
  wikimedia?: LookupDeps;
  /** Perenual for the lookup's care data; by default its API when PERENUAL_API_KEY is set, else null. */
  perenual?: PerenualDeps | null;
  /** The clock, replaceable in tests. */
  now?: () => Date;
  /** Where uploaded photos go; defaults to a folder on disk (PHOTO_DIR). */
  photos?: PhotoStorage;
}

/** Client errors Fastify itself raises, as the app's error codes. */
const FASTIFY_ERRORS: Record<number, string> = {
  404: 'not_found',
  413: 'too_large',
  415: 'unsupported_media_type',
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Builds the Fastify app without listening, so tests can call it with `app.inject()`. */
export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}) {
  const app = Fastify(options);
  const { db, config } = deps;

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.register(cookie, { secret: config.SESSION_SECRET });
  app.decorateRequest('user', null);

  app.setErrorHandler((err: FastifyError, request, reply) => {
    if (err instanceof DomainError) {
      return reply.code(err.status).send({ error: err.code, ...err.details });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.code(400).send({ error: 'invalid_request', issues: err.validation });
    }
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) request.log.error({ err }, 'request failed');
    const code = status === 500 ? 'internal_error' : (FASTIFY_ERRORS[status] ?? err.code);
    return reply.code(status).send({ error: code });
  });

  // Session cookies are SameSite=Lax, which already keeps other sites from sending them
  // with a POST. As a second layer, a state-changing request that names its origin must
  // come from the web app.
  app.addHook('onRequest', async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== config.APP_ORIGIN) {
      return reply.code(403).send({ error: 'forbidden_origin' });
    }
  });

  // Polled by the container's health check every 30 s: not worth a log line each time.
  app.get('/api/health', { logLevel: 'warn' }, async (): Promise<HealthResponse> => {
    try {
      await sql`select 1`.execute(db);
      return { status: 'ok', database: 'ok' };
    } catch {
      return { status: 'ok', database: 'unavailable' };
    }
  });

  const now = deps.now ?? (() => new Date());
  const auth = authRoutes({ db, config, google: deps.google ?? null, now });
  app.decorate('requireUser', auth.requireUser);
  app.register(auth.plugin);
  app.register(gardenRoutes({ db, now }));
  const photos = deps.photos ?? diskPhotoStorage(config.PHOTO_DIR);
  app.register(catalogRoutes({ db, now, photos }));
  app.register(cultivarRoutes({ db, now, photos }));
  app.register(taskRoutes({ db, now }));
  app.register(photoRoutes({ db, storage: photos }));
  app.register(preferenceRoutes({ db, now }));
  app.register(calendarRoutes({ db, config, google: deps.calendar ?? null, now }));
  const wikimedia =
    deps.wikimedia ?? wikimediaLookup(config.WIKIMEDIA_USER_AGENT ?? DEFAULT_USER_AGENT);
  const perenual =
    deps.perenual !== undefined
      ? deps.perenual
      : config.PERENUAL_API_KEY
        ? perenualClient(config.PERENUAL_API_KEY)
        : null;
  app.register(lookupRoutes({ db, now, wikimedia, perenual }));

  return app;
}
