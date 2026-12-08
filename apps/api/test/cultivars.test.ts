// Cultivars of a plant: adding, listing, renaming and deleting them over HTTP, who can see
// them, and the database keys that keep a planting's or photo's cultivar to its plant
// (docs/CULTIVARS-PLAN.md, phases 1-3 and 5), plantings of a cultivar, its photos, and
// copying a built-in plant, which moves your cultivars of it.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Cultivar, Plant, PlantPhoto } from '@samwise/shared';
import { diskPhotoStorage } from '../src/photos/storage.js';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser, tempPhotoDir } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());
beforeEach(() => resetUserData(db));

const TOMATO = 'a0000000-0000-0000-0000-000000000001';
const TODAY = '2027-04-01';
const NOW = new Date(`${TODAY}T08:00:00Z`);
const photoDir = tempPhotoDir();
const app = buildTestApp({ db, now: () => NOW, photos: diskPhotoStorage(photoDir) });
const signIn = (email: string) => signedInUser(db, email, NOW);

type User = Awaited<ReturnType<typeof signedInUser>>;
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

function call(user: User | null, method: Method, url: string, payload?: object) {
  return app.inject({
    method,
    url,
    cookies: user?.cookies ?? {},
    ...(payload ? { payload } : {}),
  });
}

async function addPlant(user: User, name: string): Promise<Plant> {
  const res = await call(user, 'POST', '/api/plants', { name });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

async function addCultivar(user: User, plantId: string, fields: object): Promise<Cultivar> {
  const res = await call(user, 'POST', `/api/plants/${plantId}/cultivars`, fields);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

/** Plants the plant in a new bed, as the cultivar if given. */
async function plant(user: User, bedName: string, plantId: string, cultivarId: string | null) {
  const bed = (await call(user, 'POST', '/api/beds', { name: bedName, rows: 1, cols: 2 })).json();
  const res = await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
    row: 0,
    col: 0,
    plant_id: plantId,
    planted_date: TODAY,
    ...(cultivarId ? { cultivar_id: cultivarId } : {}),
  });
  expect(res.statusCode, res.body).toBe(201);
  return { bed, planting: res.json() };
}

describe('adding and listing cultivars', () => {
  it('adds cultivars to your own plant and to a built-in one, listed by name', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, {
      name: '  Hidcote ',
      notes: 'Dark violet, compact.',
      source_url: 'https://example.com/hidcote',
    });
    expect(hidcote).toEqual({
      id: expect.any(String),
      plant_id: lavender.id,
      name: 'Hidcote',
      notes: 'Dark violet, compact.',
      source_url: 'https://example.com/hidcote',
      created_at: expect.any(String),
    });
    await addCultivar(a, lavender.id, { name: 'Munstead' });
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry', notes: '', source_url: '' });
    expect(cherry).toMatchObject({ plant_id: TOMATO, notes: null, source_url: null });

    const ofLavender = (await call(a, 'GET', `/api/plants/${lavender.id}/cultivars`)).json();
    expect(ofLavender.map((c: Cultivar) => c.name)).toEqual(['Hidcote', 'Munstead']);
    const all = (await call(a, 'GET', '/api/cultivars')).json();
    expect(all.map((c: Cultivar) => c.name)).toEqual(['Cherry', 'Hidcote', 'Munstead']);
  });

  it('refuses a name the plant’s cultivars already have, ignoring case and spaces', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const sage = await addPlant(a, 'Sage');
    await addCultivar(a, lavender.id, { name: 'Hidcote' });

    const again = await call(a, 'POST', `/api/plants/${lavender.id}/cultivars`, {
      name: ' hidcote',
    });
    expect([again.statusCode, again.json()]).toEqual([409, { error: 'cultivar_exists' }]);
    // The same name is fine for another plant, and for another user.
    await addCultivar(a, sage.id, { name: 'Hidcote' });
    const b = await signIn('b@example.com');
    await addCultivar(a, TOMATO, { name: 'Cherry' });
    await addCultivar(b, TOMATO, { name: 'Cherry' });
  });

  it('checks the fields', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const url = `/api/plants/${lavender.id}/cultivars`;
    for (const fields of [
      {},
      { name: '   ' },
      { name: 'x'.repeat(101) },
      { name: 'Hidcote', source_url: 'example.com' },
      { name: 'Hidcote', notes: 'x'.repeat(5001) },
    ]) {
      const res = await call(a, 'POST', url, fields);
      expect(res.statusCode, JSON.stringify(fields)).toBe(400);
    }
    expect((await call(a, 'POST', url, { name: 'x'.repeat(100) })).statusCode).toBe(201);
  });
});

describe('editing cultivars', () => {
  it('renames and edits, keeping names unique', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote', notes: 'Dark' });
    await addCultivar(a, lavender.id, { name: 'Munstead' });

    const url = `/api/cultivars/${hidcote.id}`;
    const renamed = await call(a, 'PATCH', url, { name: 'HIDCOTE', source_url: 'https://x.cz' });
    expect(renamed.json()).toMatchObject({
      name: 'HIDCOTE',
      notes: 'Dark',
      source_url: 'https://x.cz',
    });
    const clash = await call(a, 'PATCH', url, { name: 'munstead' });
    expect([clash.statusCode, clash.json()]).toEqual([409, { error: 'cultivar_exists' }]);
    expect((await call(a, 'PATCH', url, {})).json()).toMatchObject({ name: 'HIDCOTE' });
    expect((await call(a, 'PATCH', url, { name: '' })).statusCode).toBe(400);
  });
});

describe('deleting cultivars', () => {
  it('is refused while the cultivar is in a bed, and says which', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const { planting } = await plant(a, 'Herbs', lavender.id, hidcote.id);
    await plant(a, 'Border', lavender.id, hidcote.id);
    await plant(a, 'Front', lavender.id, null);

    const check = await call(a, 'GET', `/api/cultivars/${hidcote.id}/deletion-check`);
    expect(check.json()).toEqual({ active_beds: ['Border', 'Herbs'] });
    const refused = await call(a, 'DELETE', `/api/cultivars/${hidcote.id}`);
    expect([refused.statusCode, refused.json()]).toEqual([
      409,
      { error: 'cultivar_in_garden', beds: ['Border', 'Herbs'] },
    ]);

    // Taken out of the beds, it can go; its past plantings stay, without a cultivar.
    await call(a, 'DELETE', `/api/plantings/${planting.id}`);
    const border = await db
      .selectFrom('plantings')
      .select('id')
      .where('cultivar_id', '=', hidcote.id)
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow();
    await call(a, 'DELETE', `/api/plantings/${border.id}`);
    expect((await call(a, 'DELETE', `/api/cultivars/${hidcote.id}`)).statusCode).toBe(204);

    const plantings = await db
      .selectFrom('plantings')
      .select(['status', 'cultivar_id'])
      .where('plant_id', '=', lavender.id)
      .orderBy('status')
      .execute();
    expect(plantings).toEqual([
      { status: 'active', cultivar_id: null },
      { status: 'removed', cultivar_id: null },
      { status: 'removed', cultivar_id: null },
    ]);
    expect((await call(a, 'GET', '/api/cultivars')).json()).toEqual([]);
  });

  it('deletes its photos and their files, not the plant’s', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const file = `${a.id}/${lavender.id}/hidcote.jpg`;
    mkdirSync(path.join(photoDir, a.id, lavender.id), { recursive: true });
    writeFileSync(path.join(photoDir, file), 'jpeg');
    await db
      .insertInto('plant_photos')
      .values([
        {
          user_id: a.id,
          plant_id: lavender.id,
          cultivar_id: hidcote.id,
          kind: 'upload',
          storage_path: file,
        },
        { user_id: a.id, plant_id: lavender.id, kind: 'link', url: 'https://x.cz/l.jpg' },
      ])
      .execute();

    expect((await call(a, 'DELETE', `/api/cultivars/${hidcote.id}`)).statusCode).toBe(204);
    expect(existsSync(path.join(photoDir, file))).toBe(false);
    const left = await db.selectFrom('plant_photos').select(['url', 'cultivar_id']).execute();
    expect(left).toEqual([{ url: 'https://x.cz/l.jpg', cultivar_id: null }]);
  });

  it('go with their plant', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    await addCultivar(a, lavender.id, { name: 'Hidcote' });
    expect((await call(a, 'DELETE', `/api/plants/${lavender.id}`)).statusCode).toBe(204);
    expect((await call(a, 'GET', '/api/cultivars')).json()).toEqual([]);
  });
});

describe('plantings of a cultivar', () => {
  it('plants a cultivar, and lists it with the bed’s plantings', async () => {
    const a = await signIn('a@example.com');
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });
    const { bed, planting } = await plant(a, 'Veg', TOMATO, cherry.id);
    expect(planting).toMatchObject({ plant_id: TOMATO, cultivar_id: cherry.id });
    const plain = await call(a, 'POST', `/api/beds/${bed.id}/plantings`, {
      row: 0,
      col: 1,
      plant_id: TOMATO,
      planted_date: TODAY,
    });
    expect(plain.json().cultivar_id).toBeNull();
    const listed = (await call(a, 'GET', `/api/beds/${bed.id}/plantings`)).json();
    expect(listed.map((p: { cultivar_id: string | null }) => p.cultivar_id)).toEqual([
      cherry.id,
      null,
    ]);
  });

  it('sets, changes and clears a planting’s cultivar', async () => {
    const a = await signIn('a@example.com');
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });
    const roma = await addCultivar(a, TOMATO, { name: 'Roma' });
    const { planting } = await plant(a, 'Veg', TOMATO, null);
    const url = `/api/plantings/${planting.id}`;

    expect((await call(a, 'PATCH', url, { cultivar_id: cherry.id })).json()).toMatchObject({
      id: planting.id,
      cultivar_id: cherry.id,
    });
    expect((await call(a, 'PATCH', url, { cultivar_id: roma.id })).json().cultivar_id).toBe(
      roma.id,
    );
    expect((await call(a, 'PATCH', url, { cultivar_id: null })).json().cultivar_id).toBeNull();
    expect((await call(a, 'PATCH', url, {})).statusCode).toBe(400);
  });

  it('refuses a cultivar of another plant, another user’s, or none', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const bsCherry = await addCultivar(b, TOMATO, { name: 'Cherry' });
    const { bed, planting } = await plant(a, 'Veg', TOMATO, null);

    for (const cultivarId of [hidcote.id, bsCherry.id, '00000000-0000-0000-0000-000000000099']) {
      const planted = await call(a, 'POST', `/api/beds/${bed.id}/plantings`, {
        row: 0,
        col: 1,
        plant_id: TOMATO,
        planted_date: TODAY,
        cultivar_id: cultivarId,
      });
      expect([planted.statusCode, planted.json()]).toEqual([400, { error: 'cultivar_not_found' }]);
      const changed = await call(a, 'PATCH', `/api/plantings/${planting.id}`, {
        cultivar_id: cultivarId,
      });
      expect([changed.statusCode, changed.json()]).toEqual([400, { error: 'cultivar_not_found' }]);
    }
  });

  it('another user’s planting is not found', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const bsCherry = await addCultivar(b, TOMATO, { name: 'Cherry' });
    const { planting } = await plant(a, 'Veg', TOMATO, null);
    const res = await call(b, 'PATCH', `/api/plantings/${planting.id}`, {
      cultivar_id: bsCherry.id,
    });
    expect(res.statusCode).toBe(404);
  });

  it('a task’s places name each cell’s cultivar, as it’s called now', async () => {
    const a = await signIn('a@example.com');
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });
    const { bed } = await plant(a, 'Veg', TOMATO, cherry.id);
    await call(a, 'POST', `/api/beds/${bed.id}/plantings`, {
      row: 0,
      col: 1,
      plant_id: TOMATO,
      planted_date: TODAY,
    });
    await call(a, 'PATCH', `/api/cultivars/${cherry.id}`, { name: 'Sungold' });

    const [task] = (await call(a, 'GET', '/api/tasks')).json();
    expect(task.places).toEqual([
      {
        cell_row: 0,
        cell_col: 0,
        bed: { id: bed.id, name: 'Veg' },
        cultivar: { id: cherry.id, name: 'Sungold' },
      },
      { cell_row: 0, cell_col: 1, bed: { id: bed.id, name: 'Veg' }, cultivar: null },
    ]);
  });
});

describe('photos of a cultivar', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
  const upload = (user: User, plantId: string, cultivarId?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/plants/${plantId}/photos/upload${cultivarId ? `?cultivar_id=${cultivarId}` : ''}`,
      cookies: user.cookies,
      headers: { 'content-type': 'image/jpeg' },
      payload: JPEG,
    });
  const link = (user: User, plantId: string, n: number, cultivarId?: string) =>
    call(user, 'POST', `/api/plants/${plantId}/photos`, {
      kind: 'link',
      url: `https://x.cz/${n}.jpg`,
      ...(cultivarId ? { cultivar_id: cultivarId } : {}),
    });
  const photosOf = async (user: User, plantId: string) =>
    ((await call(user, 'GET', `/api/plants/${plantId}/photos`)).json() as PlantPhoto[]).map(
      (p) =>
        `${p.url ?? 'upload'} ${p.cultivar_id ? 'cultivar' : 'plant'}${p.is_main ? ' main' : ''}`,
    );

  it('a cultivar’s first photo is its main one, apart from the plant’s', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    await link(a, lavender.id, 1);
    const uploaded = await upload(a, lavender.id, hidcote.id);
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    expect(uploaded.json()).toMatchObject({ cultivar_id: hidcote.id, is_main: true });
    expect((await link(a, lavender.id, 2, hidcote.id)).json()).toMatchObject({
      cultivar_id: hidcote.id,
      is_main: false,
    });
    expect(await photosOf(a, lavender.id)).toEqual([
      'https://x.cz/1.jpg plant main',
      'upload cultivar main',
      'https://x.cz/2.jpg cultivar',
    ]);
  });

  it('making a photo main, or deleting the main one, stays within its cultivar', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const munstead = await addCultivar(a, lavender.id, { name: 'Munstead' });
    await link(a, lavender.id, 1);
    const h1 = (await link(a, lavender.id, 2, hidcote.id)).json();
    const h2 = (await link(a, lavender.id, 3, hidcote.id)).json();
    await link(a, lavender.id, 4, munstead.id);

    expect((await call(a, 'PUT', `/api/photos/${h2.id}/main`)).statusCode).toBe(204);
    const mains = () =>
      db
        .selectFrom('plant_photos')
        .select('url')
        .where('is_main', '=', true)
        .orderBy('url')
        .execute()
        .then((rows) => rows.map((r) => r.url));
    expect(await mains()).toEqual([
      'https://x.cz/1.jpg',
      'https://x.cz/3.jpg',
      'https://x.cz/4.jpg',
    ]);

    expect((await call(a, 'DELETE', `/api/photos/${h2.id}`)).statusCode).toBe(204);
    expect(await mains()).toEqual([
      'https://x.cz/1.jpg',
      'https://x.cz/2.jpg',
      'https://x.cz/4.jpg',
    ]);
    expect(h1.is_main).toBe(true);
  });

  it('thumbnails: the plant’s main photo, else its newest cultivar main photo', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const sage = await addPlant(a, 'Sage');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const munstead = await addCultivar(a, lavender.id, { name: 'Munstead' });
    const berggarten = await addCultivar(a, sage.id, { name: 'Berggarten' });
    await link(a, lavender.id, 1, hidcote.id);
    await link(a, lavender.id, 2, munstead.id);
    await link(a, sage.id, 3, berggarten.id);
    await link(a, sage.id, 4);

    const thumbs = (await call(a, 'GET', '/api/photos/main')).json() as PlantPhoto[];
    const byPlant = Object.fromEntries(thumbs.map((p) => [p.plant_id, p.url]));
    expect(byPlant).toEqual({
      [lavender.id]: 'https://x.cz/2.jpg', // Munstead's, the newest
      [sage.id]: 'https://x.cz/4.jpg', // the plant's own
    });
    const ofCultivars = (await call(a, 'GET', '/api/photos/main/cultivars')).json();
    expect(Object.fromEntries(ofCultivars.map((p: PlantPhoto) => [p.cultivar_id, p.url]))).toEqual({
      [hidcote.id]: 'https://x.cz/1.jpg',
      [munstead.id]: 'https://x.cz/2.jpg',
      [berggarten.id]: 'https://x.cz/3.jpg',
    });
  });

  it('refuses a cultivar of another plant, or another user’s', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const bsCherry = await addCultivar(b, TOMATO, { name: 'Cherry' });

    for (const [plantId, cultivarId] of [
      [TOMATO, hidcote.id],
      [TOMATO, bsCherry.id],
    ] as const) {
      const linked = await link(a, plantId, 1, cultivarId);
      expect([linked.statusCode, linked.json()]).toEqual([400, { error: 'cultivar_not_found' }]);
      const uploaded = await upload(a, plantId, cultivarId);
      expect([uploaded.statusCode, uploaded.json()]).toEqual([
        400,
        { error: 'cultivar_not_found' },
      ]);
    }
    expect(await db.selectFrom('plant_photos').selectAll().execute()).toEqual([]);
    expect(readdirSync(photoDir)).not.toContain(a.id); // no file left behind
    expect((await call(b, 'GET', '/api/photos/main/cultivars')).json()).toEqual([]);
  });
});

describe('copying a built-in plant', () => {
  /** The plant ids of the user's tasks, with the cells they cover, from today on. */
  async function upcomingTasks(userId: string) {
    const rows = await db
      .selectFrom('tasks')
      .leftJoin('task_plantings', 'task_plantings.task_id', 'tasks.id')
      .select(['tasks.id', 'tasks.plant_id', 'task_plantings.planting_id'])
      .where('tasks.user_id', '=', userId)
      .where('tasks.due_date', '>=', TODAY)
      .execute();
    return rows;
  }

  it('moves your cultivars, their plantings and photos to the copy, and their tasks', async () => {
    const a = await signIn('a@example.com');
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });
    await addCultivar(a, TOMATO, { name: 'Roma' });
    const { planting: ofCherry } = await plant(a, 'Veg', TOMATO, cherry.id);
    const { planting: plain } = await plant(a, 'Pots', TOMATO, null);
    await call(a, 'POST', `/api/plants/${TOMATO}/photos`, {
      kind: 'link',
      url: 'https://x.cz/cherry.jpg',
      cultivar_id: cherry.id,
    });
    await call(a, 'POST', `/api/plants/${TOMATO}/photos`, {
      kind: 'link',
      url: 'https://x.cz/t.jpg',
    });
    // An overdue task still to do keeps the cherry planting.
    const overdue = await db
      .insertInto('tasks')
      .values({ user_id: a.id, plant_id: TOMATO, task_type: 'prune', due_date: '2027-03-20' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('task_plantings')
      .values({ task_id: overdue.id, planting_id: ofCherry.id })
      .execute();
    const b = await signIn('b@example.com');
    const bsCherry = await addCultivar(b, TOMATO, { name: 'Cherry' });

    const res = await call(a, 'POST', `/api/plants/${TOMATO}/copy`, { lang: 'en' });
    expect(res.statusCode).toBe(201);
    const copy = res.json() as Plant;

    const names = (plantId: string, user: User) =>
      call(user, 'GET', `/api/plants/${plantId}/cultivars`).then((r) =>
        (r.json() as Cultivar[]).map((c) => c.name),
      );
    expect(await names(copy.id, a)).toEqual(['Cherry', 'Roma']);
    expect(await names(TOMATO, a)).toEqual([]);
    expect(await names(TOMATO, b)).toEqual(['Cherry']); // another user's stay

    const plantOf = async (plantingId: string) =>
      (
        await db
          .selectFrom('plantings')
          .select('plant_id')
          .where('id', '=', plantingId)
          .executeTakeFirstOrThrow()
      ).plant_id;
    expect(await plantOf(ofCherry.id)).toBe(copy.id);
    expect(await plantOf(plain.id)).toBe(TOMATO); // without a cultivar, it stays

    const photos = await db
      .selectFrom('plant_photos')
      .select(['url', 'plant_id'])
      .orderBy('url')
      .execute();
    expect(photos).toEqual([
      { url: 'https://x.cz/cherry.jpg', plant_id: copy.id },
      { url: 'https://x.cz/t.jpg', plant_id: TOMATO }, // the plant's own photos stay
    ]);
    const bsCherryRow = await db
      .selectFrom('plant_cultivars')
      .select('plant_id')
      .where('id', '=', bsCherry.id)
      .executeTakeFirstOrThrow();
    expect(bsCherryRow.plant_id).toBe(TOMATO);

    // Upcoming tasks: the built-in plant's cover only the plain planting, the copy's the cherry.
    const upcoming = await upcomingTasks(a.id);
    expect(
      new Set(upcoming.filter((t) => t.plant_id === TOMATO).map((t) => t.planting_id)),
    ).toEqual(new Set([plain.id]));
    expect(
      new Set(upcoming.filter((t) => t.plant_id === copy.id).map((t) => t.planting_id)),
    ).toEqual(new Set([ofCherry.id]));
    expect(upcoming.filter((t) => t.plant_id === copy.id).length).toBeGreaterThan(0);
    const stillOverdue = await db
      .selectFrom('task_plantings')
      .select('planting_id')
      .where('task_id', '=', overdue.id)
      .execute();
    expect(stillOverdue).toEqual([{ planting_id: ofCherry.id }]);
  });

  it('queues the calendar events of the tasks it moves', async () => {
    const a = await signIn('a@example.com');
    await db
      .insertInto('calendar_credentials')
      .values({
        user_id: a.id,
        refresh_token: 'r',
        access_token: 'a',
        expires_at: NOW,
        calendar_id: 'cal',
        disconnected_reason: null,
      })
      .execute();
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });
    await plant(a, 'Veg', TOMATO, cherry.id);
    const before = (await upcomingTasks(a.id)).map((t) => t.id);
    await db.deleteFrom('calendar_outbox').execute();

    const copy = (await call(a, 'POST', `/api/plants/${TOMATO}/copy`, { lang: 'en' })).json();

    const after = (await upcomingTasks(a.id)).map((t) => t.id);
    const queued = (await db.selectFrom('calendar_outbox').select('task_id').execute()).map(
      (r) => r.task_id,
    );
    // The built-in plant's tasks went (their events are to be deleted), the copy's are new.
    expect(after.some((id) => before.includes(id))).toBe(false);
    expect(new Set(queued)).toEqual(new Set([...before, ...after]));
    expect((await upcomingTasks(a.id)).every((t) => t.plant_id === copy.id)).toBe(true);
  });

  it('copying your own plant leaves its cultivars where they are', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const copy = (await call(a, 'POST', `/api/plants/${lavender.id}/copy`, { lang: 'en' })).json();
    expect((await call(a, 'GET', `/api/plants/${copy.id}/cultivars`)).json()).toEqual([]);
    expect((await call(a, 'GET', `/api/plants/${lavender.id}/cultivars`)).json()).toHaveLength(1);
  });
});

describe('another user’s cultivars', () => {
  it('can’t be seen, changed or deleted, also on a built-in plant both see', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const cherry = await addCultivar(a, TOMATO, { name: 'Cherry' });

    expect((await call(b, 'GET', '/api/cultivars')).json()).toEqual([]);
    expect((await call(b, 'GET', `/api/plants/${TOMATO}/cultivars`)).json()).toEqual([]);
    for (const c of [hidcote, cherry]) {
      const url = `/api/cultivars/${c.id}`;
      expect((await call(b, 'PATCH', url, { name: 'Mine' })).statusCode).toBe(404);
      expect((await call(b, 'GET', `${url}/deletion-check`)).statusCode).toBe(404);
      expect((await call(b, 'DELETE', url)).statusCode).toBe(404);
    }
    expect((await call(a, 'GET', '/api/cultivars')).json()).toHaveLength(2);
  });

  it('another user’s plant has no cultivars to list or add', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const url = `/api/plants/${lavender.id}/cultivars`;
    expect((await call(b, 'GET', url)).statusCode).toBe(404);
    expect((await call(b, 'POST', url, { name: 'Hidcote' })).statusCode).toBe(404);
    expect((await call(a, 'GET', url)).statusCode).toBe(200);
  });

  it('needs a signed-in user', async () => {
    expect((await call(null, 'GET', '/api/cultivars')).statusCode).toBe(401);
    expect(
      (await call(null, 'POST', `/api/plants/${TOMATO}/cultivars`, { name: 'Cherry' })).statusCode,
    ).toBe(401);
  });
});

describe('the database keys', () => {
  it('keep a planting’s and a photo’s cultivar to their plant', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const sage = await addPlant(a, 'Sage');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const { planting } = await plant(a, 'Herbs', sage.id, null);

    await expect(
      db
        .updateTable('plantings')
        .set({ cultivar_id: hidcote.id })
        .where('id', '=', planting.id)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'plantings_cultivar' });
    await expect(
      db
        .insertInto('plant_photos')
        .values({
          user_id: a.id,
          plant_id: sage.id,
          cultivar_id: hidcote.id,
          kind: 'link',
          url: 'https://x.cz/h.jpg',
        })
        .execute(),
    ).rejects.toMatchObject({ constraint: 'plant_photos_cultivar' });
  });

  it('move a cultivar’s plantings and photos with it to another plant', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const other = await addPlant(a, 'Lavender (copy)');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    await plant(a, 'Herbs', lavender.id, hidcote.id);
    await db
      .insertInto('plant_photos')
      .values({
        user_id: a.id,
        plant_id: lavender.id,
        cultivar_id: hidcote.id,
        kind: 'link',
        url: 'https://x.cz/h.jpg',
      })
      .execute();

    await db
      .updateTable('plant_cultivars')
      .set({ plant_id: other.id })
      .where('id', '=', hidcote.id)
      .execute();
    const planting = await db
      .selectFrom('plantings')
      .select('plant_id')
      .where('cultivar_id', '=', hidcote.id)
      .executeTakeFirstOrThrow();
    const photo = await db
      .selectFrom('plant_photos')
      .select('plant_id')
      .where('cultivar_id', '=', hidcote.id)
      .executeTakeFirstOrThrow();
    expect([planting.plant_id, photo.plant_id]).toEqual([other.id, other.id]);
  });

  it('allow one main photo for the plant and one for each cultivar', async () => {
    const a = await signIn('a@example.com');
    const lavender = await addPlant(a, 'Lavender');
    const hidcote = await addCultivar(a, lavender.id, { name: 'Hidcote' });
    const munstead = await addCultivar(a, lavender.id, { name: 'Munstead' });
    const main = (cultivarId: string | null, n: number) => ({
      user_id: a.id,
      plant_id: lavender.id,
      cultivar_id: cultivarId,
      kind: 'link' as const,
      url: `https://x.cz/${n}.jpg`,
      is_main: true,
    });
    await db
      .insertInto('plant_photos')
      .values([main(null, 1), main(hidcote.id, 2), main(munstead.id, 3)])
      .execute();
    await expect(
      db.insertInto('plant_photos').values(main(hidcote.id, 4)).execute(),
    ).rejects.toMatchObject({ constraint: 'plant_photos_one_cultivar_main' });
    await expect(
      db.insertInto('plant_photos').values(main(null, 5)).execute(),
    ).rejects.toMatchObject({ constraint: 'plant_photos_one_main' });
  });
});
