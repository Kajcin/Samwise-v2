import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  addPhotoBody,
  MAX_PHOTO_BYTES,
  PHOTO_TYPES,
  plantPhoto,
  uploadPhotoQuery,
} from '@samwise/shared';
import type { Db } from '../db/index.js';
import { DomainError, notFound } from '../errors.js';
import * as photos from './service.js';
import { CONTENT_TYPES, type PhotoStorage } from './storage.js';

const plantParams = z.object({ plantId: z.guid() });
const photoParams = z.object({ photoId: z.guid() });

export function photoRoutes(deps: { db: Db; storage: PhotoStorage }) {
  const { db, storage } = deps;

  return async function plugin(app: FastifyInstance) {
    const api = app.withTypeProvider<ZodTypeProvider>();
    api.addHook('preHandler', app.requireUser);
    const userId = (request: { user: { id: string } | null }) => request.user!.id;

    // Uploads are the image bytes as the request body (the browser shrinks them first).
    app.addContentTypeParser(
      [...PHOTO_TYPES],
      { parseAs: 'buffer', bodyLimit: MAX_PHOTO_BYTES },
      (_request, body, done) => done(null, body),
    );

    api.get(
      '/api/plants/:plantId/photos',
      { schema: { params: plantParams, response: { 200: z.array(plantPhoto) } } },
      (request) => photos.listPhotos(db, userId(request), request.params.plantId),
    );

    api.get('/api/photos/main', { schema: { response: { 200: z.array(plantPhoto) } } }, (request) =>
      photos.mainPhotos(db, userId(request)),
    );

    api.get(
      '/api/photos/main/cultivars',
      { schema: { response: { 200: z.array(plantPhoto) } } },
      (request) => photos.cultivarMainPhotos(db, userId(request)),
    );

    api.post(
      '/api/plants/:plantId/photos',
      { schema: { params: plantParams, body: addPhotoBody, response: { 201: plantPhoto } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(await photos.addPhoto(db, userId(request), request.params.plantId, request.body)),
    );

    api.post(
      '/api/plants/:plantId/photos/upload',
      {
        bodyLimit: MAX_PHOTO_BYTES,
        schema: {
          params: plantParams,
          querystring: uploadPhotoQuery,
          response: { 201: plantPhoto },
        },
      },
      async (request, reply) => {
        const body = request.body;
        if (!Buffer.isBuffer(body)) throw new DomainError(400, 'unsupported_image');
        const photo = await photos.uploadPhoto(
          db,
          storage,
          userId(request),
          request.params.plantId,
          body,
          request.query.cultivar_id ?? null,
        );
        return reply.code(201).send(photo);
      },
    );

    api.put(
      '/api/photos/:photoId/main',
      { schema: { params: photoParams } },
      async (request, reply) => {
        await photos.setMainPhoto(db, userId(request), request.params.photoId);
        return reply.code(204).send();
      },
    );

    api.delete(
      '/api/photos/:photoId',
      { schema: { params: photoParams } },
      async (request, reply) => {
        await photos.deletePhoto(db, storage, userId(request), request.params.photoId);
        return reply.code(204).send();
      },
    );

    api.get(
      '/api/photos/:photoId/file',
      { schema: { params: photoParams } },
      async (request, reply) => {
        const storagePath = await photos.uploadPath(db, userId(request), request.params.photoId);
        const file = await storage.open(storagePath);
        if (!file) throw notFound();
        const extension = storagePath.slice(storagePath.lastIndexOf('.') + 1);
        return reply
          .type(CONTENT_TYPES[extension] ?? 'application/octet-stream')
          .header('Cache-Control', 'private, max-age=86400, immutable') // a photo's file never changes
          .header('X-Content-Type-Options', 'nosniff')
          .send(file);
      },
    );
  };
}
