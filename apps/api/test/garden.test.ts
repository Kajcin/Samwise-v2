// Garden over HTTP. Ports of ../Samwise/supabase/tests/sql/0001_rls.test.sql,
// 0003_planting_integrity.test.sql and the service steps (7, 8, 10, 11) of
// 0018_bed_editing.test.sql.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Bed, Planting } from '@samwise/shared';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());
beforeEach(() => resetUserData(db));

const TOMATO = 'a0000000-0000-0000-0000-000000000001';
const BASIL = 'a0000000-0000-0000-0000-000000000002';
const TODAY = '2027-04-01';

const NOW = new Date(`${TODAY}T08:00:00Z`);
const app = buildTestApp({ db, now: () => NOW });
const signIn = (email: string) => signedInUser(db, email, NOW);

type User = Awaited<ReturnType<typeof signedInUser>>;

function call(
  user: User,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url, cookies: user.cookies, ...(payload ? { payload } : {}) });
}

async function newBed(user: User, name: string, rows: number, cols: number): Promise<Bed> {
  const res = await call(user, 'POST', '/api/beds', { name, rows, cols });
  expect(res.statusCode).toBe(201);
  return res.json();
}

async function plant(user: User, bedId: string, row: number, col: number, plantId = TOMATO) {
  return call(user, 'POST', `/api/beds/${bedId}/plantings`, {
    row,
    col,
    plant_id: plantId,
    planted_date: TODAY,
  });
}

async function customPlant(user: User, name: string) {
  return db
    .insertInto('plants_catalog')
    .values({ user_id: user.id, name })
    .returning('id')
    .executeTakeFirstOrThrow();
}

describe('beds', () => {
  it('needs a signed-in user', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/beds' });
    expect(res.statusCode).toBe(401);
  });

  it('creates, lists (by name), renames and reads beds', async () => {
    const user = await signIn('a@example.com');
    const herbs = await newBed(user, 'Herbs', 2, 3);
    expect(herbs).toMatchObject({ name: 'Herbs', rows: 2, cols: 3, gaps: [] });
    await newBed(user, 'Asparagus', 1, 1);

    const list = (await call(user, 'GET', '/api/beds')).json() as Bed[];
    expect(list.map((b) => b.name)).toEqual(['Asparagus', 'Herbs']);

    const renamed = await call(user, 'PATCH', `/api/beds/${herbs.id}`, { name: ' Kitchen herbs ' });
    expect(renamed.json()).toMatchObject({ name: 'Kitchen herbs' });
    const read = await call(user, 'GET', `/api/beds/${herbs.id}`);
    expect(read.json()).toMatchObject({ name: 'Kitchen herbs' });
  });

  it('refuses a blank name and sizes outside 1-20', async () => {
    const user = await signIn('a@example.com');
    for (const body of [
      { name: '  ', rows: 2, cols: 2 },
      { name: 'Big', rows: 21, cols: 2 },
      { name: 'None', rows: 0, cols: 2 },
    ]) {
      expect((await call(user, 'POST', '/api/beds', body)).statusCode).toBe(400);
    }
    const bed = await newBed(user, 'Herbs', 1, 1);
    expect((await call(user, 'PATCH', `/api/beds/${bed.id}`, { name: ' ' })).statusCode).toBe(400);
  });

  // Old test 0001 (RLS) and step 10 of 0018: another user's bed doesn't exist for you.
  it("hides other users' beds and refuses every change to them", async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const bed = await newBed(a, 'User A Bed', 3, 3);

    expect((await call(b, 'GET', '/api/beds')).json()).toEqual([]);
    for (const [method, url, payload] of [
      ['GET', `/api/beds/${bed.id}`],
      ['PATCH', `/api/beds/${bed.id}`, { name: 'Mine now' }],
      ['DELETE', `/api/beds/${bed.id}`],
      ['POST', `/api/beds/${bed.id}/slots`, { row: 0, col: 3 }],
      ['DELETE', `/api/beds/${bed.id}/slots/0/0`],
      ['GET', `/api/beds/${bed.id}/plantings`],
      [
        'POST',
        `/api/beds/${bed.id}/plantings`,
        { row: 0, col: 0, plant_id: TOMATO, planted_date: TODAY },
      ],
    ] as const) {
      const res = await call(b, method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const unchanged = (await call(a, 'GET', `/api/beds/${bed.id}`)).json();
    expect(unchanged).toMatchObject({ name: 'User A Bed', rows: 3, cols: 3, gaps: [] });
  });
});

describe('slots', () => {
  it('grow and shrink the box, moving plantings with it', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Herbs', 2, 2);
    const planted = (await plant(user, bed.id, 1, 1)).json() as Planting;

    const grown = await call(user, 'POST', `/api/beds/${bed.id}/slots`, { row: -1, col: 0 });
    expect(grown.json()).toMatchObject({ rows: 3, cols: 2, gaps: [[0, 1]] });
    const moved = (await call(user, 'GET', `/api/beds/${bed.id}/plantings`)).json() as Planting[];
    expect(moved).toEqual([{ ...planted, cell_row: 2, cell_col: 1 }]);

    const shrunk = await call(user, 'DELETE', `/api/beds/${bed.id}/slots/0/0`);
    expect(shrunk.json()).toMatchObject({ rows: 2, cols: 2, gaps: [] });
    const back = (await call(user, 'GET', `/api/beds/${bed.id}/plantings`)).json() as Planting[];
    expect(back).toEqual([{ ...planted, cell_row: 1, cell_col: 1 }]);
  });

  it('move a full bed of plants without them colliding', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Row', 1, 4);
    for (const col of [0, 1, 2, 3])
      expect((await plant(user, bed.id, 0, col)).statusCode).toBe(201);

    expect(
      (await call(user, 'POST', `/api/beds/${bed.id}/slots`, { row: 0, col: -1 })).statusCode,
    ).toBe(200);
    const cols = (
      (await call(user, 'GET', `/api/beds/${bed.id}/plantings`)).json() as Planting[]
    ).map((p) => p.cell_col);
    expect(cols).toEqual([1, 2, 3, 4]);

    expect((await call(user, 'DELETE', `/api/beds/${bed.id}/slots/0/0`)).statusCode).toBe(200);
    const after = (
      (await call(user, 'GET', `/api/beds/${bed.id}/plantings`)).json() as Planting[]
    ).map((p) => p.cell_col);
    expect(after).toEqual([0, 1, 2, 3]);
  });

  it('report refusals with their code', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Herbs', 1, 1);
    const add = (row: number, col: number) =>
      call(user, 'POST', `/api/beds/${bed.id}/slots`, { row, col });

    expect((await add(0, 0)).json()).toEqual({ error: 'slot_exists' });
    expect((await add(-1, -1)).json()).toEqual({ error: 'slot_not_adjacent' });
    const last = await call(user, 'DELETE', `/api/beds/${bed.id}/slots/0/0`);
    expect(last.statusCode).toBe(409);
    expect(last.json()).toEqual({ error: 'slot_last' });

    await db.updateTable('beds').set({ rows: 20 }).where('id', '=', bed.id).execute();
    const tooLarge = await add(20, 0);
    expect(tooLarge.statusCode).toBe(409);
    expect(tooLarge.json()).toEqual({ error: 'bed_too_large', max: 20 });
  });

  // Old test 0018, step 7.
  it('take a plant in a removed slot out, with its unfinished tasks', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Herbs', 1, 2);
    const planted = (await plant(user, bed.id, 0, 1, BASIL)).json() as Planting;
    const open = await db
      .insertInto('tasks')
      .values({ user_id: user.id, plant_id: BASIL, task_type: 'harvest', due_date: '2027-04-06' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const done = await db
      .insertInto('tasks')
      .values({
        user_id: user.id,
        plant_id: BASIL,
        task_type: 'fertilize',
        due_date: '2027-03-30',
        completed_at: new Date('2027-03-30T10:00:00Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('task_plantings')
      .values([
        { task_id: open.id, planting_id: planted.id },
        { task_id: done.id, planting_id: planted.id },
      ])
      .execute();

    const res = await call(user, 'DELETE', `/api/beds/${bed.id}/slots/0/1`);
    expect(res.json()).toMatchObject({ rows: 1, cols: 1, gaps: [] });

    const row = await db
      .selectFrom('plantings')
      .select('status')
      .where('id', '=', planted.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('removed');
    const tasks = await db.selectFrom('tasks').select('id').execute();
    expect(tasks).toEqual([{ id: done.id }]); // the completed one stays, still linked
    const links = await db.selectFrom('task_plantings').selectAll().execute();
    expect(links).toEqual([{ task_id: done.id, planting_id: planted.id }]);
  });
});

// Old test 0003, plus step 8 of 0018.
describe('planting', () => {
  it('works with built-in and own plants, in slots of your own bed', async () => {
    const user = await signIn('a@example.com');
    const sage = await customPlant(user, 'Sage');
    const bed = await newBed(user, 'A bed', 2, 3);

    const first = await plant(user, bed.id, 0, 0, TOMATO);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      bed_id: bed.id,
      cell_row: 0,
      cell_col: 0,
      plant_id: TOMATO,
      planted_date: TODAY,
      status: 'active',
    });
    expect((await plant(user, bed.id, 1, 2, sage.id)).statusCode).toBe(201);
  });

  it('refuses cells outside the bed and gaps', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'A bed', 2, 3);
    for (const [row, col] of [
      [2, 0],
      [0, 3],
    ]) {
      const res = await plant(user, bed.id, row!, col!);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'not_a_slot' });
    }
    expect((await plant(user, bed.id, -1, 0)).statusCode).toBe(400); // invalid request

    await db
      .updateTable('beds')
      .set({ gaps: JSON.stringify([[1, 2]]) })
      .where('id', '=', bed.id)
      .execute();
    expect((await plant(user, bed.id, 1, 2)).json()).toEqual({ error: 'not_a_slot' });
  });

  it("refuses another user's plant and an unknown plant", async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const private_ = await customPlant(b, 'B private plant');
    const bed = await newBed(a, 'A bed', 2, 3);

    for (const plantId of [private_.id, '00000000-0000-0000-0000-000000000000']) {
      const res = await plant(a, bed.id, 0, 1, plantId);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'plant_not_found' });
    }
  });

  it('refuses a second plant in a cell, until the first is taken out', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'A bed', 1, 1);
    const first = (await plant(user, bed.id, 0, 0)).json() as Planting;

    const second = await plant(user, bed.id, 0, 0, BASIL);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: 'cell_occupied' });

    expect((await call(user, 'DELETE', `/api/plantings/${first.id}`)).statusCode).toBe(204);
    expect((await plant(user, bed.id, 0, 0, BASIL)).statusCode).toBe(201);
    expect((await call(user, 'GET', `/api/beds/${bed.id}/plantings`)).json()).toMatchObject([
      { plant_id: BASIL },
    ]);
  });

  it('taking out keeps the row as history, is idempotent, and only for the owner', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const bed = await newBed(a, 'A bed', 1, 1);
    const planted = (await plant(a, bed.id, 0, 0)).json() as Planting;

    expect((await call(b, 'DELETE', `/api/plantings/${planted.id}`)).statusCode).toBe(404);
    expect((await call(a, 'DELETE', `/api/plantings/${planted.id}`)).statusCode).toBe(204);
    expect((await call(a, 'DELETE', `/api/plantings/${planted.id}`)).statusCode).toBe(204);
    const row = await db
      .selectFrom('plantings')
      .select('status')
      .where('id', '=', planted.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('removed');
  });
});

// Old test 0018, step 10.
describe('deleting a bed', () => {
  it('is refused while it has plants', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Full', 1, 1);
    await plant(user, bed.id, 0, 0);
    const res = await call(user, 'DELETE', `/api/beds/${bed.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'bed_not_empty' });
  });

  it('removes an empty bed with its past plantings and their generated tasks', async () => {
    const user = await signIn('a@example.com');
    const bed = await newBed(user, 'Old', 1, 1);
    const planted = (await plant(user, bed.id, 0, 0)).json() as Planting;
    const task = await db
      .insertInto('tasks')
      .values({
        user_id: user.id,
        plant_id: TOMATO,
        task_type: 'harvest',
        due_date: '2027-03-01',
        completed_at: new Date('2027-03-01T10:00:00Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('task_plantings')
      .values({ task_id: task.id, planting_id: planted.id })
      .execute();
    await call(user, 'DELETE', `/api/plantings/${planted.id}`);

    expect((await call(user, 'DELETE', `/api/beds/${bed.id}`)).statusCode).toBe(204);
    expect(await db.selectFrom('beds').selectAll().execute()).toEqual([]);
    expect(await db.selectFrom('plantings').selectAll().execute()).toEqual([]);
    expect(await db.selectFrom('tasks').selectAll().execute()).toEqual([]);
  });
});
