import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { plantLookupQuery, plantLookupResponse } from '@samwise/shared';
import type { Db } from '../db/index.js';
import type { LookupDeps } from './plants.js';
import { lookupPlants } from './service.js';

export function lookupRoutes(deps: { db: Db; now: () => Date; wikimedia: LookupDeps }) {
  const { db, now, wikimedia } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);

    // Nothing is saved here except the shared result cache.
    api.get(
      '/api/plant-lookup',
      { schema: { querystring: plantLookupQuery, response: { 200: plantLookupResponse } } },
      (request) =>
        lookupPlants(
          db,
          wikimedia,
          request.query.query,
          request.query.language,
          now(),
          request.log,
        ),
    );
  };
}
