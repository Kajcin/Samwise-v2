import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  addSlotBody,
  bed,
  createBedBody,
  createPlantingBody,
  planting,
  updatePlantingBody,
  renameBedBody,
} from '@samwise/shared';
import { utcToday } from '../dates.js';
import type { Db } from '../db/index.js';
import * as garden from './service.js';

const bedParams = z.object({ bedId: z.guid() });
const slotParams = bedParams.extend({
  row: z.coerce.number().int().min(0),
  col: z.coerce.number().int().min(0),
});

export function gardenRoutes(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    api.get('/api/beds', { schema: { response: { 200: z.array(bed) } } }, (request) =>
      garden.listBeds(db, userId(request)),
    );

    api.post(
      '/api/beds',
      { schema: { body: createBedBody, response: { 201: bed } } },
      async (request, reply) =>
        reply.code(201).send(await garden.createBed(db, userId(request), request.body)),
    );

    api.get(
      '/api/beds/:bedId',
      { schema: { params: bedParams, response: { 200: bed } } },
      (request) => garden.getBed(db, userId(request), request.params.bedId),
    );

    api.patch(
      '/api/beds/:bedId',
      { schema: { params: bedParams, body: renameBedBody, response: { 200: bed } } },
      (request) =>
        garden.renameBed(
          db,
          userId(request),
          request.params.bedId,
          request.body.name,
          utcToday(now()),
        ),
    );

    api.delete('/api/beds/:bedId', { schema: { params: bedParams } }, async (request, reply) => {
      await garden.deleteBed(db, userId(request), request.params.bedId);
      return reply.code(204).send();
    });

    api.post(
      '/api/beds/:bedId/slots',
      { schema: { params: bedParams, body: addSlotBody, response: { 200: bed } } },
      (request) =>
        garden.addBedSlot(
          db,
          userId(request),
          request.params.bedId,
          request.body.row,
          request.body.col,
          utcToday(now()),
        ),
    );

    api.delete(
      '/api/beds/:bedId/slots/:row/:col',
      { schema: { params: slotParams, response: { 200: bed } } },
      (request) =>
        garden.removeBedSlot(
          db,
          userId(request),
          request.params.bedId,
          request.params.row,
          request.params.col,
          utcToday(now()),
        ),
    );

    api.get(
      '/api/beds/:bedId/plantings',
      { schema: { params: bedParams, response: { 200: z.array(planting) } } },
      (request) => garden.listActivePlantings(db, userId(request), request.params.bedId),
    );

    api.post(
      '/api/beds/:bedId/plantings',
      { schema: { params: bedParams, body: createPlantingBody, response: { 201: planting } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await garden.createPlanting(
              db,
              userId(request),
              request.params.bedId,
              request.body,
              utcToday(now()),
            ),
          ),
    );

    api.patch(
      '/api/plantings/:plantingId',
      {
        schema: {
          params: z.object({ plantingId: z.guid() }),
          body: updatePlantingBody,
          response: { 200: planting },
        },
      },
      (request) =>
        garden.updatePlanting(
          db,
          userId(request),
          request.params.plantingId,
          request.body,
          utcToday(now()),
        ),
    );

    api.delete(
      '/api/plantings/:plantingId',
      { schema: { params: z.object({ plantingId: z.guid() }) } },
      async (request, reply) => {
        await garden.removePlanting(
          db,
          userId(request),
          request.params.plantingId,
          utcToday(now()),
        );
        return reply.code(204).send();
      },
    );
  };
}
