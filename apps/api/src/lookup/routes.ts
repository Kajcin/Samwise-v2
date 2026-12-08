import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  plantCareQuery,
  plantCareResponse,
  plantLookupQuery,
  plantLookupResponse,
} from '@samwise/shared';
import type { Db } from '../db/index.js';
import type { PerenualDeps } from './perenual.js';
import type { LookupDeps } from './plants.js';
import { lookupCare, lookupPlants } from './service.js';

export function lookupRoutes(deps: {
  db: Db;
  now: () => Date;
  wikimedia: LookupDeps;
  /** Null without PERENUAL_API_KEY: the care lookup then answers {available: false}. */
  perenual: PerenualDeps | null;
}) {
  const { db, now, wikimedia, perenual } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);

    // Nothing is saved here except the shared result cache.
    api.get(
      '/api/plant-lookup',
      { schema: { querystring: plantLookupQuery, response: { 200: plantLookupResponse } } },
      async (request) => ({
        ...(await lookupPlants(
          db,
          wikimedia,
          request.query.query,
          request.query.language,
          now(),
          request.log,
        )),
        care_available: perenual !== null,
      }),
    );

    // Care data (Perenual) for a result the user picked; nothing saved but the shared cache.
    api.get(
      '/api/plant-lookup/care',
      { schema: { querystring: plantCareQuery, response: { 200: plantCareResponse } } },
      (request) => lookupCare(db, perenual, request.query.latin_name, now(), request.log),
    );
  };
}
