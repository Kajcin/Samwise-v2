import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createTaskBody, listTasksQuery, task, updateTaskBody } from '@samwise/shared';
import type { Db } from '../db/index.js';
import * as tasks from './service.js';

export function taskRoutes(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    api.get(
      '/api/tasks',
      { schema: { querystring: listTasksQuery, response: { 200: z.array(task) } } },
      (request) => tasks.listTasks(db, userId(request), request.query),
    );

    api.post(
      '/api/tasks',
      { schema: { body: createTaskBody, response: { 201: task } } },
      async (request, reply) =>
        reply.code(201).send(await tasks.addManualTask(db, userId(request), request.body)),
    );

    api.patch(
      '/api/tasks/:taskId',
      {
        schema: {
          params: z.object({ taskId: z.guid() }),
          body: updateTaskBody,
          response: { 200: task },
        },
      },
      (request) =>
        tasks.setTaskCompleted(
          db,
          userId(request),
          request.params.taskId,
          request.body.completed,
          now(),
        ),
    );
  };
}
