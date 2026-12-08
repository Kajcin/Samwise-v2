import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { cultivar, cultivarChanges, cultivarDeletionCheck, cultivarFields } from '@samwise/shared';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';
import type { PhotoStorage } from '../photos/storage.js';
import * as cultivars from './service.js';

const plantParams = z.object({ plantId: z.guid() });
const cultivarParams = z.object({ cultivarId: z.guid() });

export function cultivarRoutes(deps: { db: Db; now: () => Date; photos: PhotoStorage }) {
  const { db, now, photos } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    api.get('/api/cultivars', { schema: { response: { 200: z.array(cultivar) } } }, (request) =>
      cultivars.listCultivars(db, userId(request)),
    );

    api.get(
      '/api/plants/:plantId/cultivars',
      { schema: { params: plantParams, response: { 200: z.array(cultivar) } } },
      (request) => cultivars.listPlantCultivars(db, userId(request), request.params.plantId),
    );

    api.post(
      '/api/plants/:plantId/cultivars',
      { schema: { params: plantParams, body: cultivarFields, response: { 201: cultivar } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await cultivars.createCultivar(
              db,
              userId(request),
              request.params.plantId,
              request.body,
            ),
          ),
    );

    api.patch(
      '/api/cultivars/:cultivarId',
      { schema: { params: cultivarParams, body: cultivarChanges, response: { 200: cultivar } } },
      (request) =>
        cultivars.updateCultivar(
          db,
          userId(request),
          request.params.cultivarId,
          request.body,
          utcToday(now()),
        ),
    );

    api.get(
      '/api/cultivars/:cultivarId/deletion-check',
      { schema: { params: cultivarParams, response: { 200: cultivarDeletionCheck } } },
      (request) => cultivars.cultivarDeletionCheck(db, userId(request), request.params.cultivarId),
    );

    api.delete(
      '/api/cultivars/:cultivarId',
      { schema: { params: cultivarParams } },
      async (request, reply) => {
        const uploads = await cultivars.deleteCultivar(
          db,
          userId(request),
          request.params.cultivarId,
          utcToday(now()),
        );
        await photos.remove(uploads); // after the commit: the rows are gone, now the files
        return reply.code(204).send();
      },
    );
  };
}
