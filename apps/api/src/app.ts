import Fastify, { type FastifyServerOptions } from 'fastify';
import { sql } from 'kysely';
import type { HealthResponse } from '@samwise/shared';
import type { Db } from './db/index.js';

export interface AppDeps {
  db: Db;
}

/** Builds the Fastify app without listening, so tests can call it with `app.inject()`. */
export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}) {
  const app = Fastify(options);

  app.get('/api/health', async (): Promise<HealthResponse> => {
    try {
      await sql`select 1`.execute(deps.db);
      return { status: 'ok', database: 'ok' };
    } catch {
      return { status: 'ok', database: 'unavailable' };
    }
  });

  return app;
}
