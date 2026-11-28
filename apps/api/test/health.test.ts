import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp } from './helpers.js';
import { createDb } from '../src/db/index.js';
import { createTestDb } from './db.js';

describe('GET /api/health', () => {
  const db = createTestDb();
  afterAll(() => db.destroy());

  it('reports the database as ok when it answers', async () => {
    const res = await buildTestApp({ db }).inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', database: 'ok' });
  });

  it('reports the database as unavailable when it does not answer', async () => {
    const deadDb = createDb('postgres://nobody:nothing@127.0.0.1:1/none');
    try {
      const res = await buildTestApp({ db: deadDb }).inject({ method: 'GET', url: '/api/health' });
      expect(res.json()).toEqual({ status: 'ok', database: 'unavailable' });
    } finally {
      await deadDb.destroy();
    }
  });
});
