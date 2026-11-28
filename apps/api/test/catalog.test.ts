// The plant catalog over HTTP. Ports of ../Samwise/supabase/tests/sql/0010_plant_editing,
// 0015_plant_traits, 0016_plant_season_months and 0017_delete_plant (their calendar parts
// move to phase 4).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CareRule, Plant } from '@samwise/shared';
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
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

function call(user: User, method: Method, url: string, payload?: object) {
  return app.inject({ method, url, cookies: user.cookies, ...(payload ? { payload } : {}) });
}

async function addPlant(user: User, fields: object): Promise<Plant> {
  const res = await call(user, 'POST', '/api/plants', fields);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

async function bedWith(user: User, name: string, plantId: string, planted = true) {
  const bed = (await call(user, 'POST', '/api/beds', { name, rows: 2, cols: 2 })).json();
  const res = await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
    row: 0,
    col: 0,
    plant_id: plantId,
    planted_date: TODAY,
  });
  expect(res.statusCode, res.body).toBe(201);
  const planting = res.json();
  if (!planted) await call(user, 'DELETE', `/api/plantings/${planting.id}`);
  return { bed, planting };
}

describe('listing and reading plants', () => {
  it('shows the built-in plants and your own, by name, but not other users’ plants', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    await addPlant(a, { name: 'Aaa first' });
    const secret = await addPlant(b, { name: 'B secret' });

    const names = ((await call(a, 'GET', '/api/plants')).json() as Plant[]).map((p) => p.name);
    expect(names[0]).toBe('Aaa first');
    expect(names).toContain('Tomato');
    expect(names).not.toContain('B secret');
    expect(names).toHaveLength(9);

    expect((await call(a, 'GET', `/api/plants/${TOMATO}`)).json()).toMatchObject({
      name: 'Tomato',
      name_cs: 'Rajče',
      user_id: null,
    });
    expect((await call(a, 'GET', `/api/plants/${secret.id}`)).statusCode).toBe(404);
  });
});

describe('adding and editing plants', () => {
  // Old test 0015 step 1 and 0016 step 1.
  it('a new plant starts without traits or seasons', async () => {
    const user = await signIn('a@example.com');
    const lavender = await addPlant(user, { name: '  Lavender ', sun_requirements: 'full_sun' });
    expect(lavender).toMatchObject({
      name: 'Lavender',
      user_id: user.id,
      life_cycle: null,
      growth_form: null,
      uses: [],
      flowering_months: [],
      harvest_months: [],
      source_url: null,
    });
  });

  // Old tests 0010 step 1, 0015 step 2 and 0016 step 2.
  it.each([
    ['a javascript: link', { source_url: 'javascript:alert(1)' }],
    ['watering every 0 days', { watering_frequency_days: 0 }],
    ['an unknown life cycle', { life_cycle: 'evergreen' }],
    ['an unknown growth form', { growth_form: 'grass' }],
    ['an unknown use', { uses: ['herb', 'medicinal'] }],
    ['month 0', { flowering_months: [0, 5] }],
    ['month 13', { harvest_months: [13] }],
    ['a blank name', { name: '  ' }],
  ])('refuses %s', async (_label, change) => {
    const user = await signIn('a@example.com');
    const chilli = await addPlant(user, { name: 'Chilli' });
    expect((await call(user, 'POST', '/api/plants', { name: 'X', ...change })).statusCode).toBe(
      400,
    );
    expect((await call(user, 'PATCH', `/api/plants/${chilli.id}`, change)).statusCode).toBe(400);
  });

  // Old test 0015 step 3.
  it('shrubs and trees have no life cycle; subshrubs and climbers may', async () => {
    const user = await signIn('a@example.com');
    const plant = await addPlant(user, { name: 'Lavender' });
    const patch = (change: object) => call(user, 'PATCH', `/api/plants/${plant.id}`, change);

    expect((await patch({ growth_form: 'shrub', life_cycle: 'perennial' })).statusCode).toBe(400);
    expect((await patch({ growth_form: 'tree', life_cycle: 'perennial' })).statusCode).toBe(400);
    expect((await patch({ growth_form: 'climber', life_cycle: 'annual' })).statusCode).toBe(200);
    // Checked against the plant as it is: it's still an annual, so it can't become a shrub...
    expect((await patch({ growth_form: 'shrub' })).statusCode).toBe(400);
    // ...unless the life cycle goes in the same change.
    const shrub = await patch({ growth_form: 'shrub', life_cycle: null, uses: ['fruit'] });
    expect(shrub.json()).toMatchObject({ growth_form: 'shrub', life_cycle: null, uses: ['fruit'] });
    const lavender = await patch({
      growth_form: 'subshrub',
      life_cycle: 'perennial',
      uses: ['herb', 'ornamental'],
    });
    expect(lavender.json()).toMatchObject({ growth_form: 'subshrub', life_cycle: 'perennial' });
  });

  // Old test 0016 step 3.
  it('stores months sorted without repeats; two seasons and the new year are fine', async () => {
    const user = await signIn('a@example.com');
    const spinach = await addPlant(user, { name: 'Spinach' });
    const res = await call(user, 'PATCH', `/api/plants/${spinach.id}`, {
      harvest_months: [10, 4, 5, 9, 4],
      flowering_months: [12, 1, 2],
    });
    expect(res.json()).toMatchObject({
      harvest_months: [4, 5, 9, 10],
      flowering_months: [1, 2, 12],
    });
  });

  it('edits the other fields, and an empty link clears it', async () => {
    const user = await signIn('a@example.com');
    const chilli = await addPlant(user, { name: 'Chilli' });
    const edited = await call(user, 'PATCH', `/api/plants/${chilli.id}`, {
      source_url: 'https://www.example.com/plants/chilli',
      notes: 'Hot!',
      watering_frequency_days: 3,
    });
    expect(edited.json()).toMatchObject({
      name: 'Chilli',
      source_url: 'https://www.example.com/plants/chilli',
      notes: 'Hot!',
      watering_frequency_days: 3,
    });
    const cleared = await call(user, 'PATCH', `/api/plants/${chilli.id}`, { source_url: '' });
    expect(cleared.json()).toMatchObject({ source_url: null, notes: 'Hot!' });
  });

  // Old test 0010 step 2.
  it('nobody can edit a built-in plant or another user’s plant', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const unused = await addPlant(a, { name: 'Unused' });

    const builtIn = await call(b, 'PATCH', `/api/plants/${TOMATO}`, { name: 'Hacked' });
    expect(builtIn.statusCode).toBe(403);
    expect(builtIn.json()).toEqual({ error: 'read_only' });
    expect(
      (await call(b, 'PATCH', `/api/plants/${unused.id}`, { name: 'Hacked' })).statusCode,
    ).toBe(404);
    expect((await call(b, 'DELETE', `/api/plants/${unused.id}`)).statusCode).toBe(404);

    expect((await call(a, 'GET', `/api/plants/${unused.id}`)).json()).toMatchObject({
      name: 'Unused',
    });
    expect((await call(a, 'GET', `/api/plants/${TOMATO}`)).json()).toMatchObject({
      name: 'Tomato',
    });
  });
});

describe('copying a plant', () => {
  it('copies a built-in plant and its care rules into your plants, in your language', async () => {
    const user = await signIn('a@example.com');
    const res = await call(user, 'POST', `/api/plants/${TOMATO}/copy`, { lang: 'cs' });
    expect(res.statusCode).toBe(201);
    const copy = res.json() as Plant;
    expect(copy).toMatchObject({
      user_id: user.id,
      name: 'Rajče',
      name_cs: null,
      notes: 'Během růstu vyvazujte ke kolíku nebo opoře.',
      notes_cs: null,
      species: 'Solanum lycopersicum',
      uses: ['vegetable'],
      flowering_months: [6, 7, 8],
    });

    const rules = (
      await call(user, 'GET', `/api/plants/${copy.id}/care-rules`)
    ).json() as CareRule[];
    const original = (
      await call(user, 'GET', `/api/plants/${TOMATO}/care-rules`)
    ).json() as CareRule[];
    expect(rules).toHaveLength(original.length);
    const transplant = rules.find((r) => r.task_type === 'transplant')!;
    expect(transplant).toMatchObject({
      offset_days: 21,
      notes: 'Po posledních mrazech.',
      notes_cs: null,
    });
  });

  it('copies in English by default', async () => {
    const user = await signIn('a@example.com');
    const copy = (await call(user, 'POST', `/api/plants/${TOMATO}/copy`, {})).json();
    expect(copy).toMatchObject({ name: 'Tomato', notes: 'Stake or cage as it grows.' });
  });

  it('can’t copy another user’s plant', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const secret = await addPlant(b, { name: 'Secret' });
    expect((await call(a, 'POST', `/api/plants/${secret.id}/copy`, {})).statusCode).toBe(404);
  });
});

describe('care rules', () => {
  it('can be added, replaced and deleted on your own plant', async () => {
    const user = await signIn('a@example.com');
    const sage = await addPlant(user, { name: 'Sage' });

    const added = await call(user, 'POST', `/api/plants/${sage.id}/care-rules`, {
      task_type: 'prune',
      timing_type: 'yearly',
      month: 4,
      month_part: 'early',
      notes: 'Before new growth',
    });
    expect(added.statusCode, added.body).toBe(201);
    const rule = added.json() as CareRule;
    expect(rule).toMatchObject({
      task_type: 'prune',
      timing_type: 'yearly',
      month: 4,
      month_part: 'early',
      offset_days: null,
      recurrence_days: null,
      months: [],
      season: null,
      notes: 'Before new growth',
    });

    const replaced = await call(user, 'PUT', `/api/care-rules/${rule.id}`, {
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 14,
      months: [8, 5, 6, 5],
    });
    expect(replaced.json()).toMatchObject({
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 14,
      months: [5, 6, 8],
      month: null,
      month_part: null,
      notes: null,
    });

    expect((await call(user, 'DELETE', `/api/care-rules/${rule.id}`)).statusCode).toBe(204);
    expect((await call(user, 'GET', `/api/plants/${sage.id}/care-rules`)).json()).toEqual([]);
  });

  it.each([
    ['an offset rule without days', { timing_type: 'offset_from_planting' }],
    ['a repeating rule without days', { timing_type: 'recurring' }],
    ['a yearly rule without a month', { timing_type: 'yearly' }],
    ['a yearly rule in month 13', { timing_type: 'yearly', month: 13 }],
    [
      'months and a season together',
      { timing_type: 'recurring', recurrence_days: 7, months: [5], season: 'harvest' },
    ],
    ['an unknown task type', { timing_type: 'yearly', month: 5, task_type: 'water' }],
  ])('refuses %s', async (_label, rule) => {
    const user = await signIn('a@example.com');
    const sage = await addPlant(user, { name: 'Sage' });
    const res = await call(user, 'POST', `/api/plants/${sage.id}/care-rules`, {
      task_type: 'prune',
      ...rule,
    });
    expect(res.statusCode).toBe(400);
  });

  it('of built-in and other users’ plants can’t be changed', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const secret = await addPlant(b, { name: 'Secret' });
    const tomatoRule = (
      (await call(a, 'GET', `/api/plants/${TOMATO}/care-rules`)).json() as CareRule[]
    )[0]!;
    const rule = { task_type: 'prune', timing_type: 'yearly', month: 3 };

    expect((await call(a, 'POST', `/api/plants/${TOMATO}/care-rules`, rule)).statusCode).toBe(403);
    expect((await call(a, 'PUT', `/api/care-rules/${tomatoRule.id}`, rule)).statusCode).toBe(403);
    expect((await call(a, 'DELETE', `/api/care-rules/${tomatoRule.id}`)).statusCode).toBe(403);
    expect((await call(a, 'POST', `/api/plants/${secret.id}/care-rules`, rule)).statusCode).toBe(
      404,
    );
    expect((await call(a, 'GET', `/api/plants/${secret.id}/care-rules`)).statusCode).toBe(404);
  });
});

// Old tests 0017 and 0010 step 3.
describe('deleting a plant', () => {
  it('the check lists the beds it’s in and the completed tasks that would go', async () => {
    const user = await signIn('a@example.com');
    const inGarden = await addPlant(user, { name: 'In the garden' });
    const wasPlanted = await addPlant(user, { name: 'Was planted' });
    await bedWith(user, 'Veg', inGarden.id);
    await bedWith(user, 'Herbs', inGarden.id);
    const { planting } = await bedWith(user, 'Old', wasPlanted.id, false);
    const done = await db
      .insertInto('tasks')
      .values({
        user_id: user.id,
        plant_id: wasPlanted.id,
        task_type: 'harvest',
        due_date: '2027-03-27',
        completed_at: NOW,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('task_plantings')
      .values({ task_id: done.id, planting_id: planting.id })
      .execute();

    expect((await call(user, 'GET', `/api/plants/${inGarden.id}/deletion-check`)).json()).toEqual({
      active_beds: ['Herbs', 'Veg'],
      completed_tasks: 0,
    });
    expect((await call(user, 'GET', `/api/plants/${wasPlanted.id}/deletion-check`)).json()).toEqual(
      {
        active_beds: [],
        completed_tasks: 1,
      },
    );
  });

  it('is refused while the plant is in a bed, and nothing changes', async () => {
    const user = await signIn('a@example.com');
    const chilli = await addPlant(user, { name: 'Chilli' });
    await bedWith(user, 'Bed', chilli.id);
    const res = await call(user, 'DELETE', `/api/plants/${chilli.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'plant_in_garden', beds: ['Bed'] });
    expect((await call(user, 'GET', `/api/plants/${chilli.id}`)).statusCode).toBe(200);
  });

  it('removes a plant planted only in the past with its rules, plantings and tasks', async () => {
    const user = await signIn('a@example.com');
    const was = await addPlant(user, { name: 'Was planted' });
    await call(user, 'POST', `/api/plants/${was.id}/care-rules`, {
      task_type: 'harvest',
      timing_type: 'offset_from_planting',
      offset_days: 30,
    });
    const { planting } = await bedWith(user, 'Old', was.id, false);
    const done = await db
      .insertInto('tasks')
      .values({
        user_id: user.id,
        plant_id: was.id,
        task_type: 'harvest',
        due_date: '2027-03-27',
        completed_at: NOW,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('task_plantings')
      .values({ task_id: done.id, planting_id: planting.id })
      .execute();
    const never = await addPlant(user, { name: 'Never planted' });

    expect((await call(user, 'DELETE', `/api/plants/${was.id}`)).statusCode).toBe(204);
    expect((await call(user, 'DELETE', `/api/plants/${never.id}`)).statusCode).toBe(204);

    const left = await db
      .selectFrom('plants_catalog')
      .select('id')
      .where('user_id', '=', user.id)
      .execute();
    expect(left).toEqual([]);
    expect(
      await db.selectFrom('care_rules').select('id').where('plant_id', '=', was.id).execute(),
    ).toEqual([]);
    expect(await db.selectFrom('plantings').selectAll().execute()).toEqual([]);
    expect(await db.selectFrom('tasks').selectAll().execute()).toEqual([]);
  });

  it('only your own plants: not another user’s, not a built-in one', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const mine = await addPlant(a, { name: 'In the garden' });
    await bedWith(a, 'Herbs', mine.id);

    expect((await call(b, 'DELETE', `/api/plants/${mine.id}`)).statusCode).toBe(404);
    expect((await call(b, 'DELETE', `/api/plants/${TOMATO}`)).statusCode).toBe(403);
    expect((await call(b, 'GET', `/api/plants/${mine.id}/deletion-check`)).statusCode).toBe(404);
    // A built-in plant's check shows only your own beds.
    await bedWith(a, 'Basil bed', BASIL);
    expect((await call(b, 'GET', `/api/plants/${BASIL}/deletion-check`)).json()).toEqual({
      active_beds: [],
      completed_tasks: 0,
    });
  });
});
