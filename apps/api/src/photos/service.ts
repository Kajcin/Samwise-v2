// Each user's photos of plants (their own plants and built-in ones). Ports the old
// trigger plant_photos_keep_main and set_main_plant_photo (migration 0014).
//
// One main photo per user and plant: the first photo becomes it, and deleting it passes
// it to the newest remaining photo.
import { randomUUID } from 'node:crypto';
import type { Selectable, Transaction } from 'kysely';
import type { AddPhoto, PlantPhoto } from '@samwise/shared';
import type { Db } from '../db/index.js';
import type { Database } from '../db/schema.js';
import { DomainError, notFound } from '../errors.js';
import { sniffImageType, type PhotoStorage } from './storage.js';

type Trx = Transaction<Database>;

const PHOTO_COLUMNS = [
  'id',
  'plant_id',
  'kind',
  'url',
  'storage_path',
  'attribution',
  'is_main',
  'created_at',
] as const;

type PhotoRow = Pick<Selectable<Database['plant_photos']>, (typeof PHOTO_COLUMNS)[number]>;

function toPhoto(row: PhotoRow): PlantPhoto {
  return {
    id: row.id,
    plant_id: row.plant_id,
    kind: row.kind,
    url: row.url,
    attribution: row.attribution,
    is_main: row.is_main,
    created_at: row.created_at.toISOString(),
    display_url: row.storage_path ? `/api/photos/${row.id}/file` : row.url!,
  };
}

/** The plant must be one the user can see: built-in or their own. */
async function assertVisiblePlant(db: Db, userId: string, plantId: string) {
  const plant = await db
    .selectFrom('plants_catalog')
    .select('id')
    .where('id', '=', plantId)
    .where((eb) => eb.or([eb('user_id', 'is', null), eb('user_id', '=', userId)]))
    .executeTakeFirst();
  if (!plant) throw notFound();
}

/** The user's photos of a plant: the main one first, then the newest. */
export async function listPhotos(db: Db, userId: string, plantId: string): Promise<PlantPhoto[]> {
  await assertVisiblePlant(db, userId, plantId);
  const rows = await db
    .selectFrom('plant_photos')
    .select(PHOTO_COLUMNS)
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .orderBy('is_main', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map(toPhoto);
}

/** The user's main photo of every plant that has one (for the catalog list). */
export async function mainPhotos(db: Db, userId: string): Promise<PlantPhoto[]> {
  const rows = await db
    .selectFrom('plant_photos')
    .select(PHOTO_COLUMNS)
    .where('user_id', '=', userId)
    .where('is_main', '=', true)
    .execute();
  return rows.map(toPhoto);
}

/** Inserts a photo, making it the main one if the plant has none yet. */
async function insertPhoto(
  trx: Trx,
  values: {
    user_id: string;
    plant_id: string;
    kind: PlantPhoto['kind'];
    url?: string | null;
    storage_path?: string | null;
    attribution?: PlantPhoto['attribution'];
  },
): Promise<PlantPhoto> {
  // Lock the user's photos of the plant, so two first photos can't both become main.
  const existing = await trx
    .selectFrom('plant_photos')
    .select(['id', 'is_main'])
    .where('user_id', '=', values.user_id)
    .where('plant_id', '=', values.plant_id)
    .forUpdate()
    .execute();
  const row = await trx
    .insertInto('plant_photos')
    .values({
      user_id: values.user_id,
      plant_id: values.plant_id,
      kind: values.kind,
      url: values.url ?? null,
      storage_path: values.storage_path ?? null,
      attribution: values.attribution ? JSON.stringify(values.attribution) : null,
      is_main: !existing.some((p) => p.is_main),
    })
    .returning(PHOTO_COLUMNS)
    .executeTakeFirstOrThrow();
  return toPhoto(row);
}

/** A link or a Wikimedia Commons picture, shown from its own site. */
export async function addPhoto(
  db: Db,
  userId: string,
  plantId: string,
  photo: AddPhoto,
): Promise<PlantPhoto> {
  await assertVisiblePlant(db, userId, plantId);
  return db.transaction().execute((trx) =>
    insertPhoto(trx, {
      user_id: userId,
      plant_id: plantId,
      kind: photo.kind,
      url: photo.url,
      attribution: photo.kind === 'wikimedia' ? photo.attribution : null,
    }),
  );
}

/** Stores an uploaded image (JPEG, PNG or WebP, by its bytes) and adds it to the plant. */
export async function uploadPhoto(
  db: Db,
  storage: PhotoStorage,
  userId: string,
  plantId: string,
  bytes: Buffer,
): Promise<PlantPhoto> {
  await assertVisiblePlant(db, userId, plantId);
  const type = sniffImageType(bytes);
  if (!type) throw new DomainError(400, 'unsupported_image');

  const storagePath = `${userId}/${plantId}/${randomUUID()}.${type}`;
  await storage.save(storagePath, bytes);
  try {
    return await db.transaction().execute((trx) =>
      insertPhoto(trx, {
        user_id: userId,
        plant_id: plantId,
        kind: 'upload',
        storage_path: storagePath,
      }),
    );
  } catch (err) {
    await storage.remove([storagePath]); // don't leave an orphan file
    throw err;
  }
}

/** Makes the photo the main one of its plant. */
export async function setMainPhoto(db: Db, userId: string, photoId: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const photo = await ownPhoto(trx, userId, photoId);
    await trx
      .updateTable('plant_photos')
      .set({ is_main: false })
      .where('user_id', '=', userId)
      .where('plant_id', '=', photo.plant_id)
      .where('is_main', '=', true)
      .execute();
    await trx
      .updateTable('plant_photos')
      .set({ is_main: true })
      .where('id', '=', photoId)
      .execute();
  });
}

/** Deletes the photo (an upload's file too); a deleted main photo passes on to the newest. */
export async function deletePhoto(
  db: Db,
  storage: PhotoStorage,
  userId: string,
  photoId: string,
): Promise<void> {
  const storagePath = await db.transaction().execute(async (trx) => {
    const photo = await ownPhoto(trx, userId, photoId);
    await trx.deleteFrom('plant_photos').where('id', '=', photoId).execute();
    if (photo.is_main) {
      const newest = await trx
        .selectFrom('plant_photos')
        .select('id')
        .where('user_id', '=', userId)
        .where('plant_id', '=', photo.plant_id)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      if (newest) {
        await trx
          .updateTable('plant_photos')
          .set({ is_main: true })
          .where('id', '=', newest.id)
          .execute();
      }
    }
    return photo.storage_path;
  });
  if (storagePath) await storage.remove([storagePath]);
}

/** The storage path of the user's uploaded photo, for serving its file. */
export async function uploadPath(db: Db, userId: string, photoId: string): Promise<string> {
  const photo = await db
    .selectFrom('plant_photos')
    .select('storage_path')
    .where('id', '=', photoId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!photo?.storage_path) throw notFound();
  return photo.storage_path;
}

/** The user's photo, locked with the rest of its plant's photos. */
async function ownPhoto(trx: Trx, userId: string, photoId: string) {
  const photo = await trx
    .selectFrom('plant_photos')
    .select(['plant_id', 'is_main', 'storage_path'])
    .where('id', '=', photoId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!photo) throw notFound();
  await trx
    .selectFrom('plant_photos')
    .select('id')
    .where('user_id', '=', userId)
    .where('plant_id', '=', photo.plant_id)
    .forUpdate()
    .execute();
  return photo;
}
