import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  careRule,
  careRuleFields,
  copyPlantBody,
  plant,
  plantChanges,
  plantDeletionCheck,
  plantFields,
} from '@samwise/shared';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';
import type { PhotoStorage } from '../photos/storage.js';
import * as catalog from './service.js';

const plantParams = z.object({ plantId: z.guid() });
const ruleParams = z.object({ ruleId: z.guid() });

export function catalogRoutes(deps: { db: Db; now: () => Date; photos: PhotoStorage }) {
  const { db, now, photos } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    api.get('/api/plants', { schema: { response: { 200: z.array(plant) } } }, (request) =>
      catalog.listPlants(db, userId(request)),
    );

    api.post(
      '/api/plants',
      { schema: { body: plantFields, response: { 201: plant } } },
      async (request, reply) =>
        reply.code(201).send(await catalog.createPlant(db, userId(request), request.body)),
    );

    api.get(
      '/api/plants/:plantId',
      { schema: { params: plantParams, response: { 200: plant } } },
      (request) => catalog.getPlant(db, userId(request), request.params.plantId),
    );

    api.patch(
      '/api/plants/:plantId',
      { schema: { params: plantParams, body: plantChanges, response: { 200: plant } } },
      (request) =>
        catalog.updatePlant(
          db,
          userId(request),
          request.params.plantId,
          request.body,
          utcToday(now()),
        ),
    );

    api.post(
      '/api/plants/:plantId/copy',
      { schema: { params: plantParams, body: copyPlantBody, response: { 201: plant } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await catalog.copyPlant(
              db,
              userId(request),
              request.params.plantId,
              request.body.lang,
              utcToday(now()),
            ),
          ),
    );

    api.get(
      '/api/plants/:plantId/deletion-check',
      { schema: { params: plantParams, response: { 200: plantDeletionCheck } } },
      (request) => catalog.plantDeletionCheck(db, userId(request), request.params.plantId),
    );

    api.delete(
      '/api/plants/:plantId',
      { schema: { params: plantParams } },
      async (request, reply) => {
        const uploads = await catalog.deletePlant(db, userId(request), request.params.plantId);
        await photos.remove(uploads); // after the commit: the rows are gone, now the files
        return reply.code(204).send();
      },
    );

    api.get(
      '/api/plants/:plantId/care-rules',
      { schema: { params: plantParams, response: { 200: z.array(careRule) } } },
      (request) => catalog.listCareRules(db, userId(request), request.params.plantId),
    );

    api.post(
      '/api/plants/:plantId/care-rules',
      { schema: { params: plantParams, body: careRuleFields, response: { 201: careRule } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await catalog.addCareRule(
              db,
              userId(request),
              request.params.plantId,
              request.body,
              utcToday(now()),
            ),
          ),
    );

    api.put(
      '/api/care-rules/:ruleId',
      { schema: { params: ruleParams, body: careRuleFields, response: { 200: careRule } } },
      (request) =>
        catalog.replaceCareRule(
          db,
          userId(request),
          request.params.ruleId,
          request.body,
          utcToday(now()),
        ),
    );

    api.delete(
      '/api/care-rules/:ruleId',
      { schema: { params: ruleParams } },
      async (request, reply) => {
        await catalog.deleteCareRule(db, userId(request), request.params.ruleId, utcToday(now()));
        return reply.code(204).send();
      },
    );
  };
}
