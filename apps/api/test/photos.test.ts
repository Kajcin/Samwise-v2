// Plant photos over HTTP. Port of ../Samwise/supabase/tests/sql/0014_plant_photos, plus
// uploads, serving files and deleting them.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PlantPhoto } from '@samwise/shared';
import { diskPhotoStorage, sniffImageType } from '../src/photos/storage.js';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser, tempPhotoDir } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());

const TOMATO = 'a0000000-0000-0000-0000-000000000001';
const NOW = new Date('2027-04-10T08:00:00Z');
const photoDir = tempPhotoDir();
beforeEach(async () => {
  await resetUserData(db);
  rmSync(photoDir, { recursive: true, force: true }); // files of earlier tests
});
const app = buildTestApp({ db, now: () => NOW, photos: diskPhotoStorage(photoDir) });
const signIn = (email: string) => signedInUser(db, email, NOW);

// The smallest files that start like real JPEG, PNG and WebP images.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(50, 2)]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
  Buffer.alloc(20),
]);

type User = Awaited<ReturnType<typeof signedInUser>>;

function call(
  user: User,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url, cookies: user.cookies, ...(payload ? { payload } : {}) });
}

function upload(user: User, plantId: string, bytes: Buffer, type = 'image/jpeg') {
  return app.inject({
    method: 'POST',
    url: `/api/plants/${plantId}/photos/upload`,
    cookies: user.cookies,
    headers: { 'content-type': type },
    payload: bytes,
  });
}

async function ownPlant(user: User, name: string) {
  return (await call(user, 'POST', '/api/plants', { name })).json() as { id: string };
}

async function addLink(user: User, plantId: string, url: string): Promise<PlantPhoto> {
  const res = await call(user, 'POST', `/api/plants/${plantId}/photos`, { kind: 'link', url });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

const filesOnDisk = () =>
  existsSync(photoDir)
    ? readdirSync(photoDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    : [];

describe('photos (old test 0014)', () => {
  it('the first photo of each plant is the main one; your own plants and built-in ones', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');

    const link = await addLink(user, sage.id, 'https://example.com/sage-1.jpg');
    const uploaded = (await upload(user, sage.id, JPEG)).json() as PlantPhoto;
    const wiki = await call(user, 'POST', `/api/plants/${TOMATO}/photos`, {
      kind: 'wikimedia',
      url: 'https://upload.wikimedia.org/tomato.jpg',
      attribution: {
        author: 'Someone',
        license: 'CC BY-SA 4.0',
        licenseUrl: null,
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Tomato.jpg',
      },
    });
    expect(wiki.statusCode, wiki.body).toBe(201);

    expect(link).toMatchObject({
      kind: 'link',
      is_main: true,
      display_url: 'https://example.com/sage-1.jpg',
    });
    expect(uploaded).toMatchObject({
      kind: 'upload',
      is_main: false,
      url: null,
      display_url: `/api/photos/${uploaded.id}/file`,
    });
    expect(wiki.json()).toMatchObject({
      kind: 'wikimedia',
      is_main: true,
      attribution: { author: 'Someone' },
    });

    const main = (await call(user, 'GET', '/api/photos/main')).json() as PlantPhoto[];
    expect(main.map((p) => p.id).sort()).toEqual([link.id, wiki.json().id].sort());
  });

  it('refuses non-web addresses, incomplete credits, and photos of another user’s plant', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const sage = await ownPlant(a, 'Sage');
    const secret = await ownPlant(b, "B's plant");

    expect(
      (
        await call(a, 'POST', `/api/plants/${sage.id}/photos`, {
          kind: 'link',
          url: 'javascript:alert(1)',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(a, 'POST', `/api/plants/${sage.id}/photos`, {
          kind: 'upload',
          url: 'https://x.cz/a.jpg',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(a, 'POST', `/api/plants/${sage.id}/photos`, {
          kind: 'wikimedia',
          url: 'https://x.cz/a.jpg',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(a, 'POST', `/api/plants/${secret.id}/photos`, {
          kind: 'link',
          url: 'https://x.cz/a.jpg',
        })
      ).statusCode,
    ).toBe(404);
    expect((await upload(a, secret.id, JPEG)).statusCode).toBe(404);
    expect(filesOnDisk()).toEqual([]);
  });

  it('switching the main photo, and deleting the main one passes it to the newest', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');
    const first = await addLink(user, sage.id, 'https://example.com/1.jpg');
    const second = await addLink(user, sage.id, 'https://example.com/2.jpg');
    await db
      .updateTable('plant_photos')
      .set({ created_at: new Date('2027-04-01T00:00:00Z') })
      .where('id', '=', first.id)
      .execute();

    expect((await call(user, 'PUT', `/api/photos/${second.id}/main`)).statusCode).toBe(204);
    const list = (await call(user, 'GET', `/api/plants/${sage.id}/photos`)).json() as PlantPhoto[];
    expect(list.map((p) => [p.id, p.is_main])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);

    expect((await call(user, 'DELETE', `/api/photos/${second.id}`)).statusCode).toBe(204);
    const after = (await call(user, 'GET', `/api/plants/${sage.id}/photos`)).json() as PlantPhoto[];
    expect(after.map((p) => [p.id, p.is_main])).toEqual([[first.id, true]]);
  });

  it('another user sees none of them, not even on a built-in plant, and can’t change them', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const photo = await addLink(a, TOMATO, 'https://example.com/tomato.jpg');

    expect((await call(b, 'GET', `/api/plants/${TOMATO}/photos`)).json()).toEqual([]);
    expect((await call(b, 'GET', '/api/photos/main')).json()).toEqual([]);
    expect((await call(b, 'PUT', `/api/photos/${photo.id}/main`)).statusCode).toBe(404);
    expect((await call(b, 'DELETE', `/api/photos/${photo.id}`)).statusCode).toBe(404);
    expect((await call(a, 'GET', `/api/plants/${TOMATO}/photos`)).json()).toHaveLength(1);
  });

  it('deleting a plant deletes its photos and their files', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');
    await upload(user, sage.id, JPEG);
    await addLink(user, sage.id, 'https://example.com/sage.jpg');
    expect(filesOnDisk()).toHaveLength(1);

    expect((await call(user, 'DELETE', `/api/plants/${sage.id}`)).statusCode).toBe(204);
    expect(await db.selectFrom('plant_photos').selectAll().execute()).toEqual([]);
    expect(filesOnDisk()).toEqual([]);
  });
});

describe('uploads', () => {
  it('stores JPEG, PNG and WebP in the user’s folder, by the file’s bytes', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');
    for (const [bytes, type] of [
      [JPEG, 'image/jpeg'],
      [PNG, 'image/png'],
      [WEBP, 'image/webp'],
    ] as const) {
      expect((await upload(user, sage.id, bytes, type)).statusCode).toBe(201);
    }
    const paths = (await db.selectFrom('plant_photos').select('storage_path').execute()).map(
      (p) => p.storage_path!,
    );
    expect(paths.map((p) => p.split('.').pop()).sort()).toEqual(['jpg', 'png', 'webp']);
    expect(paths.every((p) => p.startsWith(`${user.id}/${sage.id}/`))).toBe(true);
    expect(filesOnDisk()).toHaveLength(3);
  });

  it('refuses something that isn’t an image, whatever it claims to be', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');
    const fake = await upload(
      user,
      sage.id,
      Buffer.from('<script>alert(1)</script>'),
      'image/jpeg',
    );
    expect(fake.statusCode).toBe(400);
    expect(fake.json()).toEqual({ error: 'unsupported_image' });
    const gif = await upload(user, sage.id, Buffer.from('GIF89a'), 'image/gif');
    expect(gif.statusCode).toBe(415);
    expect(filesOnDisk()).toEqual([]);
  });

  it('refuses files over 5 MB', async () => {
    const user = await signIn('a@example.com');
    const sage = await ownPlant(user, 'Sage');
    const big = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await upload(user, sage.id, big);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: 'too_large' });
  });

  it('serves an upload to its owner only, with its type, and deletes the file with the photo', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const sage = await ownPlant(a, 'Sage');
    const photo = (await upload(a, sage.id, PNG, 'image/png')).json() as PlantPhoto;

    const file = await call(a, 'GET', photo.display_url);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['cache-control']).toContain('private');
    expect(file.rawPayload.equals(PNG)).toBe(true);
    expect((await call(b, 'GET', photo.display_url)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: photo.display_url })).statusCode).toBe(401);

    expect((await call(a, 'DELETE', `/api/photos/${photo.id}`)).statusCode).toBe(204);
    expect(filesOnDisk()).toEqual([]);
    expect((await call(a, 'GET', photo.display_url)).statusCode).toBe(404);
  });
});

describe('disk storage', () => {
  it('refuses paths that aren’t plain user/plant/file names', async () => {
    const storage = diskPhotoStorage(tempPhotoDir());
    for (const bad of [
      '../x/y.jpg',
      'a/b',
      'a/b/c/d.jpg',
      'a/../b.jpg',
      'a/b/c d.jpg',
      path.join('a', 'b', 'c.jpg').replace(/\//g, '\\'),
    ]) {
      await expect(storage.save(bad, JPEG)).rejects.toThrow(/invalid photo path/);
    }
    await expect(storage.open('missing/plant/x.jpg')).resolves.toBeNull();
    await storage.remove(['missing/plant/x.jpg']); // no error
  });

  it('knows images by their first bytes', () => {
    expect(sniffImageType(JPEG)).toBe('jpg');
    expect(sniffImageType(PNG)).toBe('png');
    expect(sniffImageType(WEBP)).toBe('webp');
    expect(sniffImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});
