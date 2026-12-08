// Beds and plantings. Every function is scoped to one user: another user's bed or
// planting is "not found" (this replaces the old RLS policies).
import type { Transaction } from 'kysely';
import {
  MAX_BED_SIZE,
  type Bed,
  type CreateBed,
  type CreatePlanting,
  type Planting,
  type UpdatePlanting,
} from '@samwise/shared';
import { inBed, ofPlanting, queueUpcomingTaskEvents } from '../calendar/outbox.js';
import type { Db } from '../db/index.js';
import type { Database } from '../db/schema.js';
import { DomainError, isUniqueViolation, notFound } from '../errors.js';
import { deleteTasksWithoutPlantings, detachPlantingFromOpenTasks } from '../tasks/links.js';
import { syncPlantTasks } from '../tasks/sync.js';
import { addSlot, hasSlot, removeSlot, type Position, type ShapeResult } from './shape.js';

type Trx = Transaction<Database>;

const BED_COLUMNS = ['id', 'name', 'rows', 'cols', 'gaps'] as const;
const PLANTING_COLUMNS = [
  'id',
  'bed_id',
  'cell_row',
  'cell_col',
  'plant_id',
  'planted_date',
  'status',
  'cultivar_id',
] as const;

// --- Beds -------------------------------------------------------------------------------

export function listBeds(db: Db, userId: string): Promise<Bed[]> {
  return db
    .selectFrom('beds')
    .select(BED_COLUMNS)
    .where('user_id', '=', userId)
    .orderBy('name')
    .orderBy('id')
    .execute();
}

export async function getBed(db: Db, userId: string, bedId: string): Promise<Bed> {
  const bed = await db
    .selectFrom('beds')
    .select(BED_COLUMNS)
    .where('id', '=', bedId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!bed) throw notFound();
  return bed;
}

export function createBed(db: Db, userId: string, values: CreateBed): Promise<Bed> {
  return db
    .insertInto('beds')
    .values({ user_id: userId, name: values.name, rows: values.rows, cols: values.cols })
    .returning(BED_COLUMNS)
    .executeTakeFirstOrThrow();
}

export async function renameBed(
  db: Db,
  userId: string,
  bedId: string,
  name: string,
  today: string,
): Promise<Bed> {
  return db.transaction().execute(async (trx) => {
    const bed = await trx
      .updateTable('beds')
      .set({ name })
      .where('id', '=', bedId)
      .where('user_id', '=', userId)
      .returning(BED_COLUMNS)
      .executeTakeFirst();
    if (!bed) throw notFound();
    // The events of the tasks of the plants in it say where they grow.
    await queueUpcomingTaskEvents(trx, userId, today, inBed(bedId));
    return bed;
  });
}

/**
 * Deletes a bed without plants, with its past plantings. Generated tasks left without
 * any planting go too (as with the old trigger), completed or not.
 */
export async function deleteBed(db: Db, userId: string, bedId: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await lockBed(trx, userId, bedId);
    const active = await trx
      .selectFrom('plantings')
      .select('id')
      .where('bed_id', '=', bedId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (active) throw new DomainError(409, 'bed_not_empty');

    const linked = await trx
      .selectFrom('task_plantings')
      .innerJoin('plantings', 'plantings.id', 'task_plantings.planting_id')
      .select('task_plantings.task_id')
      .where('plantings.bed_id', '=', bedId)
      .execute();
    await trx.deleteFrom('beds').where('id', '=', bedId).execute(); // plantings cascade
    await deleteTasksWithoutPlantings(
      trx,
      linked.map((l) => l.task_id),
    );
  });
}

// --- Slots ------------------------------------------------------------------------------

/** Adds a slot (see shape.addSlot); plantings move with the box. */
export async function addBedSlot(
  db: Db,
  userId: string,
  bedId: string,
  row: number,
  col: number,
  today: string,
): Promise<Bed> {
  return db.transaction().execute(async (trx) => {
    const bed = await lockBed(trx, userId, bedId);
    return applyShape(trx, userId, bed, addSlot(bed, row, col), today);
  });
}

/**
 * Removes a slot (see shape.removeSlot). A plant in it is taken out (kept as history) and
 * leaves its unfinished tasks; the rest of the plantings move with the box.
 */
export async function removeBedSlot(
  db: Db,
  userId: string,
  bedId: string,
  row: number,
  col: number,
  today: string,
): Promise<Bed> {
  return db.transaction().execute(async (trx) => {
    const bed = await lockBed(trx, userId, bedId);
    const result = removeSlot(bed, row, col);
    if ('error' in result) throw new DomainError(409, result.error);

    const planted = await trx
      .selectFrom('plantings')
      .select(['id', 'plant_id'])
      .where('bed_id', '=', bedId)
      .where('cell_row', '=', row)
      .where('cell_col', '=', col)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (planted) await takeOut(trx, userId, planted, today);
    return applyShape(trx, userId, bed, result, today);
  });
}

async function lockBed(trx: Trx, userId: string, bedId: string): Promise<Bed> {
  const bed = await trx
    .selectFrom('beds')
    .select(BED_COLUMNS)
    .where('id', '=', bedId)
    .where('user_id', '=', userId)
    .forUpdate()
    .executeTakeFirst();
  if (!bed) throw notFound();
  return bed;
}

async function applyShape(
  trx: Trx,
  userId: string,
  bed: Bed,
  result: ShapeResult,
  today: string,
): Promise<Bed> {
  if ('error' in result) {
    const details = result.error === 'bed_too_large' ? { max: MAX_BED_SIZE } : {};
    throw new DomainError(409, result.error, details);
  }
  const { shape, shift } = result;
  if (shift[0] !== 0 || shift[1] !== 0) {
    await shiftPlantings(trx, bed.id, shift);
    // The events of the tasks of the plants in it say where they grow.
    await queueUpcomingTaskEvents(trx, userId, today, inBed(bed.id));
  }
  return trx
    .updateTable('beds')
    .set({ rows: shape.rows, cols: shape.cols, gaps: JSON.stringify(shape.gaps) })
    .where('id', '=', bed.id)
    .returning(BED_COLUMNS)
    .executeTakeFirstOrThrow();
}

/**
 * Moves the bed's active plantings by `shift`, one by one in an order where none lands on
 * a cell another still occupies (the one-plant-per-cell index is checked row by row).
 */
async function shiftPlantings(trx: Trx, bedId: string, [dr, dc]: Position): Promise<void> {
  const plantings = await trx
    .selectFrom('plantings')
    .select(['id', 'cell_row', 'cell_col'])
    .where('bed_id', '=', bedId)
    .where('status', '=', 'active')
    .execute();
  plantings.sort(
    (a, b) =>
      b.cell_row * Math.sign(dr) - a.cell_row * Math.sign(dr) ||
      b.cell_col * Math.sign(dc) - a.cell_col * Math.sign(dc),
  );
  for (const p of plantings) {
    await trx
      .updateTable('plantings')
      .set({ cell_row: p.cell_row + dr, cell_col: p.cell_col + dc })
      .where('id', '=', p.id)
      .execute();
  }
}

// --- Plantings --------------------------------------------------------------------------

export async function listActivePlantings(
  db: Db,
  userId: string,
  bedId: string,
): Promise<Planting[]> {
  await getBed(db, userId, bedId);
  return db
    .selectFrom('plantings')
    .select(PLANTING_COLUMNS)
    .where('bed_id', '=', bedId)
    .where('status', '=', 'active')
    .orderBy('cell_row')
    .orderBy('cell_col')
    .execute();
}

/**
 * Plants a plant (built-in or the user's own) in a slot of the user's bed, and gives it
 * its tasks. Port of the old trigger check_planting_integrity plus the task trigger.
 */
export async function createPlanting(
  db: Db,
  userId: string,
  bedId: string,
  values: CreatePlanting,
  today: string,
): Promise<Planting> {
  return db.transaction().execute(async (trx) => {
    const bed = await lockBed(trx, userId, bedId);
    if (!hasSlot(bed, values.row, values.col)) throw new DomainError(400, 'not_a_slot');

    const plant = await trx
      .selectFrom('plants_catalog')
      .select('id')
      .where('id', '=', values.plant_id)
      .where((eb) => eb.or([eb('user_id', 'is', null), eb('user_id', '=', userId)]))
      .executeTakeFirst();
    if (!plant) throw new DomainError(400, 'plant_not_found');
    if (values.cultivar_id)
      await assertCultivarOf(trx, userId, values.plant_id, values.cultivar_id);

    let planting: Planting;
    try {
      planting = await trx
        .insertInto('plantings')
        .values({
          user_id: userId,
          bed_id: bedId,
          cell_row: values.row,
          cell_col: values.col,
          plant_id: values.plant_id,
          planted_date: values.planted_date,
          cultivar_id: values.cultivar_id,
        })
        .returning(PLANTING_COLUMNS)
        .executeTakeFirstOrThrow();
    } catch (err) {
      if (isUniqueViolation(err, 'plantings_one_active_per_cell')) {
        throw new DomainError(409, 'cell_occupied');
      }
      throw err;
    }
    await syncPlantTasks(trx, userId, values.plant_id, { today, prune: true });
    return planting;
  });
}

/** The cultivar must be one of the user's cultivars of the plant. */
async function assertCultivarOf(
  trx: Trx,
  userId: string,
  plantId: string,
  cultivarId: string,
): Promise<void> {
  const cultivar = await trx
    .selectFrom('plant_cultivars')
    .select('id')
    .where('id', '=', cultivarId)
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .executeTakeFirst();
  if (!cultivar) throw new DomainError(400, 'cultivar_not_found');
}

/**
 * Sets or clears which cultivar of its plant a planting is (also of a past planting, to
 * correct its history). The upcoming tasks it's in name the cultivar in their events.
 */
export async function updatePlanting(
  db: Db,
  userId: string,
  plantingId: string,
  changes: UpdatePlanting,
  today: string,
): Promise<Planting> {
  return db.transaction().execute(async (trx) => {
    const planting = await trx
      .selectFrom('plantings')
      .select(PLANTING_COLUMNS)
      .where('id', '=', plantingId)
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!planting) throw notFound();
    if (planting.cultivar_id === changes.cultivar_id) return planting;
    if (changes.cultivar_id) {
      await assertCultivarOf(trx, userId, planting.plant_id, changes.cultivar_id);
    }
    const updated = await trx
      .updateTable('plantings')
      .set({ cultivar_id: changes.cultivar_id })
      .where('id', '=', plantingId)
      .returning(PLANTING_COLUMNS)
      .executeTakeFirstOrThrow();
    await queueUpcomingTaskEvents(trx, userId, today, ofPlanting(plantingId));
    return updated;
  });
}

/** Takes a planting out of its bed. The row stays (status 'removed') as history. */
export async function removePlanting(
  db: Db,
  userId: string,
  plantingId: string,
  today: string,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const planting = await trx
      .selectFrom('plantings')
      .select(['id', 'plant_id', 'status'])
      .where('id', '=', plantingId)
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!planting) throw notFound();
    if (planting.status === 'removed') return;
    await takeOut(trx, userId, planting, today);
  });
}

async function takeOut(
  trx: Trx,
  userId: string,
  planting: { id: string; plant_id: string },
  today: string,
): Promise<void> {
  await trx
    .updateTable('plantings')
    .set({ status: 'removed' })
    .where('id', '=', planting.id)
    .execute();
  await detachPlantingFromOpenTasks(trx, planting.id);
  await syncPlantTasks(trx, userId, planting.plant_id, { today, prune: true });
}
