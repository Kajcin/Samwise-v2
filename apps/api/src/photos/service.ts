// Each user's photos of plants (their own plants and built-in ones) and of their cultivars.
// Ports the old trigger plant_photos_keep_main and set_main_plant_photo (migration 0014).
//
// One main photo per user and plant among the plant's own photos, and one per cultivar
// among the cultivar's (its "scope"): the first photo becomes it, and deleting it passes it
// to the newest remaining photo of the same scope.
import { randomUUID } from 'node:crypto';
import type { ExpressionBuilder, Selectable, Transaction } from 'kysely';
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
  'cultivar_id',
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
    cultivar_id: row.cultivar_id,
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

/** Photos of the same scope: the plant's own (no cultivar), or one cultivar's. */
function inScope(cultivarId: string | null) {
  return (eb: ExpressionBuilder<Database, 'plant_photos'>) =>
    cultivarId === null
      ? eb('plant_photos.cultivar_id', 'is', null)
      : eb('plant_photos.cultivar_id', '=', cultivarId);
}

/** A cultivar to photograph must be one of the user's cultivars of the plant. */
async function assertCultivarOf(db: Db, userId: string, plantId: string, cultivarId: string) {
  const cultivar = await db
    .selectFrom('plant_cultivars')
    .select('id')
    .where('id', '=', cultivarId)
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .executeTakeFirst();
  if (!cultivar) throw new DomainError(400, 'cultivar_not_found');
}

/**
 * The user's photos of a plant and of its cultivars (`cultivar_id` says whose): the plant's
 * own first, then each cultivar's together; within each, the main one first, then the newest.
 */
export async function listPhotos(db: Db, userId: string, plantId: string): Promise<PlantPhoto[]> {
  await assertVisiblePlant(db, userId, plantId);
  const rows = await db
    .selectFrom('plant_photos')
    .select(PHOTO_COLUMNS)
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .orderBy((eb) => eb('cultivar_id', 'is not', null)) // the plant's own first,
    .orderBy('cultivar_id') // then each cultivar's together
    .orderBy('is_main', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map(toPhoto);
}

/**
 * One photo for every plant the user has photos of (the catalog's and the garden's
 * thumbnail): the plant's main photo, or if it has only its cultivars' photos, the newest
 * of their main photos (`cultivar_id` says which).
 */
export async function mainPhotos(db: Db, userId: string): Promise<PlantPhoto[]> {
  const rows = await db
    .selectFrom('plant_photos')
    .select(PHOTO_COLUMNS)
    .distinctOn('plant_id')
    .where('user_id', '=', userId)
    .where('is_main', '=', true)
    .orderBy('plant_id')
    .orderBy((eb) => eb('cultivar_id', 'is not', null)) // the plant's own first
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map(toPhoto);
}

/** The main photo of each of the user's cultivars that has photos. */
export async function cultivarMainPhotos(db: Db, userId: string): Promise<PlantPhoto[]> {
  const rows = await db
    .selectFrom('plant_photos')
    .select(PHOTO_COLUMNS)
    .where('user_id', '=', userId)
    .where('is_main', '=', true)
    .where('cultivar_id', 'is not', null)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map(toPhoto);
}

/** Inserts a photo, making it the main one if its scope (plant or cultivar) has none yet. */
async function insertPhoto(
  trx: Trx,
  values: {
    user_id: string;
    plant_id: string;
    cultivar_id: string | null;
    kind: PlantPhoto['kind'];
    url?: string | null;
    storage_path?: string | null;
    attribution?: PlantPhoto['attribution'];
  },
): Promise<PlantPhoto> {
  // Lock the user's photos of the plant, so two first photos can't both become main.
  const existing = await trx
    .selectFrom('plant_photos')
    .select(['id', 'is_main', 'cultivar_id'])
    .where('user_id', '=', values.user_id)
    .where('plant_id', '=', values.plant_id)
    .forUpdate()
    .execute();
  const scope = existing.filter((p) => p.cultivar_id === values.cultivar_id);
  const row = await trx
    .insertInto('plant_photos')
    .values({
      user_id: values.user_id,
      plant_id: values.plant_id,
      cultivar_id: values.cultivar_id,
      kind: values.kind,
      url: values.url ?? null,
      storage_path: values.storage_path ?? null,
      attribution: values.attribution ? JSON.stringify(values.attribution) : null,
      is_main: !scope.some((p) => p.is_main),
    })
    .returning(PHOTO_COLUMNS)
    .executeTakeFirstOrThrow();
  return toPhoto(row);
}

/** A link or a Wikimedia Commons picture, shown from its own site; of a cultivar if given. */
export async function addPhoto(
  db: Db,
  userId: string,
  plantId: string,
  photo: AddPhoto,
): Promise<PlantPhoto> {
  await assertVisiblePlant(db, userId, plantId);
  const cultivarId = photo.cultivar_id ?? null;
  if (cultivarId) await assertCultivarOf(db, userId, plantId, cultivarId);
  return db.transaction().execute((trx) =>
    insertPhoto(trx, {
      user_id: userId,
      plant_id: plantId,
      cultivar_id: cultivarId,
      kind: photo.kind,
      url: photo.url,
      attribution: photo.kind === 'wikimedia' ? photo.attribution : null,
    }),
  );
}

/**
 * Stores an uploaded image (JPEG, PNG or WebP, by its bytes) and adds it to the plant, or
 * to one of its cultivars.
 */
export async function uploadPhoto(
  db: Db,
  storage: PhotoStorage,
  userId: string,
  plantId: string,
  bytes: Buffer,
  cultivarId: string | null = null,
): Promise<PlantPhoto> {
  await assertVisiblePlant(db, userId, plantId);
  if (cultivarId) await assertCultivarOf(db, userId, plantId, cultivarId);
  const type = sniffImageType(bytes);
  if (!type) throw new DomainError(400, 'unsupported_image');

  const storagePath = `${userId}/${plantId}/${randomUUID()}.${type}`;
  await storage.save(storagePath, bytes);
  try {
    return await db.transaction().execute((trx) =>
      insertPhoto(trx, {
        user_id: userId,
        plant_id: plantId,
        cultivar_id: cultivarId,
        kind: 'upload',
        storage_path: storagePath,
      }),
    );
  } catch (err) {
    await storage.remove([storagePath]); // don't leave an orphan file
    throw err;
  }
}

/** Makes the photo the main one of its plant, or of its cultivar. */
export async function setMainPhoto(db: Db, userId: string, photoId: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const photo = await ownPhoto(trx, userId, photoId);
    await trx
      .updateTable('plant_photos')
      .set({ is_main: false })
      .where('user_id', '=', userId)
      .where('plant_id', '=', photo.plant_id)
      .where(inScope(photo.cultivar_id))
      .where('is_main', '=', true)
      .execute();
    await trx
      .updateTable('plant_photos')
      .set({ is_main: true })
      .where('id', '=', photoId)
      .execute();
  });
}

/**
 * Deletes the photo (an upload's file too); a deleted main photo passes on to the newest
 * of its scope (the plant's own photos, or its cultivar's).
 */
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
        .where(inScope(photo.cultivar_id))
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
    .select(['plant_id', 'cultivar_id', 'is_main', 'storage_path'])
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
