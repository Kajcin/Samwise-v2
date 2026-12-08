// Cultivars of a plant ("Hidcote" lavender). A cultivar is its owner's, also when its plant
// is a built-in one: another user's cultivar is "not found". Everything that decides care
// stays on the plant (docs/CULTIVARS-PLAN.md).
import type { Transaction } from 'kysely';
import type {
  Cultivar,
  CultivarChanges,
  CultivarDeletionCheck,
  CultivarFields,
} from '@samwise/shared';
import { getPlant } from '../catalog/service.js';
import { ofCultivar, queueUpcomingTaskEvents } from '../calendar/outbox.js';
import type { Db } from '../db/index.js';
import type { Database } from '../db/schema.js';
import { DomainError, isUniqueViolation, notFound } from '../errors.js';

type Trx = Transaction<Database>;

const CULTIVAR_COLUMNS = ['id', 'plant_id', 'name', 'notes', 'source_url', 'created_at'] as const;

function toCultivar(row: {
  id: string;
  plant_id: string;
  name: string;
  notes: string | null;
  source_url: string | null;
  created_at: Date;
}): Cultivar {
  return { ...row, created_at: row.created_at.toISOString() };
}

/** A name another of the plant's cultivars has (ignoring case) is refused. */
function duplicateName(err: unknown): never {
  if (isUniqueViolation(err, 'plant_cultivars_one_name')) {
    throw new DomainError(409, 'cultivar_exists');
  }
  throw err;
}

/** All of the user's cultivars, of every plant (for the catalog and the garden). */
export async function listCultivars(db: Db, userId: string): Promise<Cultivar[]> {
  const rows = await db
    .selectFrom('plant_cultivars')
    .select(CULTIVAR_COLUMNS)
    .where('user_id', '=', userId)
    .orderBy('name')
    .orderBy('id')
    .execute();
  return rows.map(toCultivar);
}

/** The user's cultivars of a plant they can see (built-in or their own). */
export async function listPlantCultivars(
  db: Db,
  userId: string,
  plantId: string,
): Promise<Cultivar[]> {
  await getPlant(db, userId, plantId);
  const rows = await db
    .selectFrom('plant_cultivars')
    .select(CULTIVAR_COLUMNS)
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .orderBy('name')
    .orderBy('id')
    .execute();
  return rows.map(toCultivar);
}

/** Adds a cultivar to a plant the user can see; built-in plants too, without copying them. */
export async function createCultivar(
  db: Db,
  userId: string,
  plantId: string,
  fields: CultivarFields,
): Promise<Cultivar> {
  await getPlant(db, userId, plantId);
  const row = await db
    .insertInto('plant_cultivars')
    .values({ ...fields, user_id: userId, plant_id: plantId })
    .returning(CULTIVAR_COLUMNS)
    .executeTakeFirstOrThrow()
    .catch(duplicateName);
  return toCultivar(row);
}

/** One of the user's cultivars, locked for a change. */
async function ownCultivar(trx: Trx, userId: string, cultivarId: string) {
  const row = await trx
    .selectFrom('plant_cultivars')
    .select(CULTIVAR_COLUMNS)
    .where('id', '=', cultivarId)
    .where('user_id', '=', userId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

/** Edits the cultivar; a new name goes into the events of its plantings' upcoming tasks. */
export async function updateCultivar(
  db: Db,
  userId: string,
  cultivarId: string,
  changes: CultivarChanges,
  today: string,
): Promise<Cultivar> {
  return db.transaction().execute(async (trx) => {
    const current = await ownCultivar(trx, userId, cultivarId);
    if (Object.keys(changes).length === 0) return toCultivar(current);
    const row = await trx
      .updateTable('plant_cultivars')
      .set(changes)
      .where('id', '=', cultivarId)
      .returning(CULTIVAR_COLUMNS)
      .executeTakeFirstOrThrow()
      .catch(duplicateName);
    if (row.name !== current.name) {
      await queueUpcomingTaskEvents(trx, userId, today, ofCultivar(cultivarId));
    }
    return toCultivar(row);
  });
}

async function activeBedNames(db: Db | Trx, cultivarId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('plantings')
    .innerJoin('beds', 'beds.id', 'plantings.bed_id')
    .select('beds.name')
    .distinct()
    .where('plantings.cultivar_id', '=', cultivarId)
    .where('plantings.status', '=', 'active')
    .orderBy('beds.name')
    .execute();
  return rows.map((r) => r.name);
}

/** The beds the cultivar is in now: while there are any, it can't be deleted. */
export async function cultivarDeletionCheck(
  db: Db,
  userId: string,
  cultivarId: string,
): Promise<CultivarDeletionCheck> {
  const exists = await db
    .selectFrom('plant_cultivars')
    .select('id')
    .where('id', '=', cultivarId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!exists) throw notFound();
  return { active_beds: await activeBedNames(db, cultivarId) };
}

/**
 * Deletes the user's cultivar with its photos; its past plantings stay, without a cultivar.
 * Refused while it's in a bed. Returns the storage paths of its uploaded photos, for the
 * caller to delete once the transaction is committed.
 */
export async function deleteCultivar(
  db: Db,
  userId: string,
  cultivarId: string,
  today: string,
): Promise<string[]> {
  return db.transaction().execute(async (trx) => {
    await ownCultivar(trx, userId, cultivarId);
    const beds = await activeBedNames(trx, cultivarId);
    if (beds.length > 0) throw new DomainError(409, 'cultivar_in_garden', { beds });

    const uploads = await trx
      .selectFrom('plant_photos')
      .select('storage_path')
      .where('cultivar_id', '=', cultivarId)
      .where('storage_path', 'is not', null)
      .execute();
    // Upcoming tasks of its past plantings (done ahead of time) lose its name.
    await queueUpcomingTaskEvents(trx, userId, today, ofCultivar(cultivarId));
    // Its photos cascade; its past plantings lose their cultivar (on delete set null).
    await trx.deleteFrom('plant_cultivars').where('id', '=', cultivarId).execute();
    return uploads.map((u) => u.storage_path!);
  });
}
