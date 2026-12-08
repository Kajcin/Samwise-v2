// The plant catalog: built-in plants (read-only, visible to everyone) and each user's own
// plants, with their care rules. Another user's plant is "not found".
import type { Transaction } from 'kysely';
import {
  plantFields,
  type CareRule,
  type CareRuleFields,
  type Plant,
  type PlantChanges,
  type PlantDeletionCheck,
  type PlantFields,
} from '@samwise/shared';
import { queueTaskEvents, queueUpcomingTaskEvents } from '../calendar/outbox.js';
import type { Db } from '../db/index.js';
import type { Database } from '../db/schema.js';
import { DomainError, notFound } from '../errors.js';
import { deleteTasksWithoutPlantings } from '../tasks/links.js';
import { syncPlantTasks } from '../tasks/sync.js';

type Trx = Transaction<Database>;
type Lang = 'en' | 'cs';

const PLANT_COLUMNS = [
  'id',
  'user_id',
  'name',
  'name_cs',
  'species',
  'sun_requirements',
  'watering_frequency_days',
  'notes',
  'notes_cs',
  'source_url',
  'life_cycle',
  'growth_form',
  'uses',
  'flowering_months',
  'harvest_months',
] as const;

const RULE_COLUMNS = [
  'id',
  'plant_id',
  'task_type',
  'timing_type',
  'offset_days',
  'recurrence_days',
  'month',
  'month_part',
  'months',
  'season',
  'notes',
  'notes_cs',
] as const;

// --- Plants -----------------------------------------------------------------------------

/** Built-in plants and the user's own, by name. */
export function listPlants(db: Db, userId: string): Promise<Plant[]> {
  return db
    .selectFrom('plants_catalog')
    .select(PLANT_COLUMNS)
    .where((eb) => eb.or([eb('user_id', 'is', null), eb('user_id', '=', userId)]))
    .orderBy('name')
    .orderBy('id')
    .execute();
}

/** A plant the user can see: built-in or their own. */
export async function getPlant(db: Db, userId: string, plantId: string): Promise<Plant> {
  const plant = await db
    .selectFrom('plants_catalog')
    .select(PLANT_COLUMNS)
    .where('id', '=', plantId)
    .where((eb) => eb.or([eb('user_id', 'is', null), eb('user_id', '=', userId)]))
    .executeTakeFirst();
  if (!plant) throw notFound();
  return plant;
}

/** One of the user's own plants, locked for a change; built-in plants are read-only. */
async function ownPlant(trx: Trx, userId: string, plantId: string): Promise<Plant> {
  const plant = await trx
    .selectFrom('plants_catalog')
    .select(PLANT_COLUMNS)
    .where('id', '=', plantId)
    .where((eb) => eb.or([eb('user_id', 'is', null), eb('user_id', '=', userId)]))
    .forUpdate()
    .executeTakeFirst();
  if (!plant) throw notFound();
  if (plant.user_id === null) throw new DomainError(403, 'read_only');
  return plant;
}

export function createPlant(db: Db, userId: string, fields: PlantFields): Promise<Plant> {
  return db
    .insertInto('plants_catalog')
    .values({ ...fields, user_id: userId })
    .returning(PLANT_COLUMNS)
    .executeTakeFirstOrThrow();
}

/**
 * Changes some fields of the user's own plant. If its harvest or flowering months change
 * and a care rule follows them, its upcoming tasks follow too.
 */
export async function updatePlant(
  db: Db,
  userId: string,
  plantId: string,
  changes: PlantChanges,
  today: string,
): Promise<Plant> {
  return db.transaction().execute(async (trx) => {
    const current = await ownPlant(trx, userId, plantId);
    const merged = plantFields.safeParse({ ...current, ...changes });
    if (!merged.success) {
      throw new DomainError(400, 'invalid_request', { issues: merged.error.issues });
    }
    // plantFields keeps only the editable fields (not id, user_id or the Czech texts).
    const updated = await trx
      .updateTable('plants_catalog')
      .set(merged.data)
      .where('id', '=', plantId)
      .returning(PLANT_COLUMNS)
      .executeTakeFirstOrThrow();

    const seasonsChanged =
      !sameMonths(current.harvest_months, updated.harvest_months) ||
      !sameMonths(current.flowering_months, updated.flowering_months);
    if (seasonsChanged && (await hasSeasonalRule(trx, plantId))) {
      await syncPlantTasks(trx, userId, plantId, { today, prune: true });
    }
    if (current.name !== updated.name || current.name_cs !== updated.name_cs) {
      // Event titles name the plant.
      await queueUpcomingTaskEvents(trx, userId, today, (eb) => eb('tasks.plant_id', '=', plantId));
    }
    return updated;
  });
}

function sameMonths(a: number[], b: number[]) {
  return a.length === b.length && a.every((m, i) => m === b[i]);
}

async function hasSeasonalRule(trx: Trx, plantId: string): Promise<boolean> {
  const rule = await trx
    .selectFrom('care_rules')
    .select('id')
    .where('plant_id', '=', plantId)
    .where('season', 'is not', null)
    .executeTakeFirst();
  return rule !== undefined;
}

/**
 * Copies a plant (usually a built-in one) and its care rules into the user's own plants,
 * so they can be edited. The copy takes the name and notes in `lang` as its own texts.
 *
 * Copying a built-in plant also moves the user's cultivars of it to the copy, and with them
 * (by the database's cascading keys) their photos and plantings: those then get their
 * tasks from the copy. The built-in plant's upcoming tasks let go of them (their calendar
 * events are queued); overdue unfinished ones keep them, so nothing still to do is lost.
 */
export async function copyPlant(
  db: Db,
  userId: string,
  plantId: string,
  lang: Lang,
  today: string,
): Promise<Plant> {
  return db.transaction().execute(async (trx) => {
    const source = await getPlant(trx, userId, plantId);
    const rules = await trx
      .selectFrom('care_rules')
      .select(RULE_COLUMNS)
      .where('plant_id', '=', plantId)
      .orderBy('id')
      .execute();

    const { id: _id, user_id: _owner, name_cs: _nameCs, notes_cs: _notesCs, ...fields } = source;
    const copy = await trx
      .insertInto('plants_catalog')
      .values({
        ...fields,
        user_id: userId,
        name: inLang(source.name, source.name_cs, lang),
        notes: inLang(source.notes, source.notes_cs, lang),
      })
      .returning(PLANT_COLUMNS)
      .executeTakeFirstOrThrow();

    if (rules.length > 0) {
      await trx
        .insertInto('care_rules')
        .values(
          rules.map(({ id: _rid, plant_id: _pid, notes_cs, ...rule }) => ({
            ...rule,
            plant_id: copy.id,
            notes: inLang(rule.notes, notes_cs, lang),
          })),
        )
        .execute();
    }

    if (source.user_id === null) {
      const moved = await trx
        .updateTable('plant_cultivars')
        .set({ plant_id: copy.id })
        .where('user_id', '=', userId)
        .where('plant_id', '=', plantId)
        .returning('id')
        .execute();
      if (moved.length > 0) {
        await syncPlantTasks(trx, userId, plantId, { today, prune: true });
        await syncPlantTasks(trx, userId, copy.id, { today, prune: true });
      }
    }
    return copy;
  });
}

function inLang<T extends string | null>(text: T, czech: string | null, lang: Lang): T | string {
  return (lang === 'cs' && czech) || text;
}

/** The beds the user's plant is in now, and the completed tasks deleting it would take. */
export async function plantDeletionCheck(
  db: Db,
  userId: string,
  plantId: string,
): Promise<PlantDeletionCheck> {
  await getPlant(db, userId, plantId);
  const [beds, done] = await Promise.all([
    activeBedNames(db, userId, plantId),
    db
      .selectFrom('tasks')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('plant_id', '=', plantId)
      .where('user_id', '=', userId)
      .where('completed_at', 'is not', null)
      .executeTakeFirstOrThrow(),
  ]);
  return { active_beds: beds, completed_tasks: Number(done.count) };
}

async function activeBedNames(db: Db, userId: string, plantId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('plantings')
    .innerJoin('beds', 'beds.id', 'plantings.bed_id')
    .select('beds.name')
    .distinct()
    .where('plantings.plant_id', '=', plantId)
    .where('plantings.user_id', '=', userId)
    .where('plantings.status', '=', 'active')
    .orderBy('beds.name')
    .execute();
  return rows.map((r) => r.name);
}

/**
 * Deletes the user's own plant with its care rules, photos, past plantings and their
 * tasks. Refused while the plant is in a bed. Returns the storage paths of its uploaded
 * photos, for the caller to delete once the transaction is committed.
 */
export async function deletePlant(db: Db, userId: string, plantId: string): Promise<string[]> {
  return db.transaction().execute(async (trx) => {
    await ownPlant(trx, userId, plantId);
    const beds = await activeBedNames(trx, userId, plantId);
    if (beds.length > 0) throw new DomainError(409, 'plant_in_garden', { beds });

    const uploads = await trx
      .selectFrom('plant_photos')
      .select('storage_path')
      .where('plant_id', '=', plantId)
      .where('storage_path', 'is not', null)
      .execute();
    const linked = await trx
      .selectFrom('task_plantings')
      .innerJoin('plantings', 'plantings.id', 'task_plantings.planting_id')
      .select('task_plantings.task_id')
      .where('plantings.plant_id', '=', plantId)
      .execute();
    // Every task of the plant goes, so do their calendar events.
    const tasks = await trx
      .selectFrom('tasks')
      .select('id')
      .where('plant_id', '=', plantId)
      .execute();
    await queueTaskEvents(
      trx,
      tasks.map((t) => t.id),
    );
    await trx.deleteFrom('plantings').where('plant_id', '=', plantId).execute();
    await deleteTasksWithoutPlantings(
      trx,
      linked.map((l) => l.task_id),
    );
    // Rules, photos and the plant's remaining tasks cascade.
    await trx.deleteFrom('plants_catalog').where('id', '=', plantId).execute();
    return uploads.map((u) => u.storage_path!);
  });
}

// --- Care rules -------------------------------------------------------------------------

export async function listCareRules(db: Db, userId: string, plantId: string): Promise<CareRule[]> {
  await getPlant(db, userId, plantId);
  return db
    .selectFrom('care_rules')
    .select(RULE_COLUMNS)
    .where('plant_id', '=', plantId)
    .orderBy('id')
    .execute();
}

/** Adds a rule to the user's own plant; its upcoming tasks follow (old migration 0020). */
export async function addCareRule(
  db: Db,
  userId: string,
  plantId: string,
  fields: CareRuleFields,
  today: string,
): Promise<CareRule> {
  return db.transaction().execute(async (trx) => {
    await ownPlant(trx, userId, plantId);
    const rule = await trx
      .insertInto('care_rules')
      .values({ ...fields, plant_id: plantId })
      .returning(RULE_COLUMNS)
      .executeTakeFirstOrThrow();
    await syncPlantTasks(trx, userId, plantId, { today, prune: true });
    return rule;
  });
}

/** Replaces a rule of the user's own plant; upcoming tasks follow, done ones stay. */
export async function replaceCareRule(
  db: Db,
  userId: string,
  ruleId: string,
  fields: CareRuleFields,
  today: string,
): Promise<CareRule> {
  return db.transaction().execute(async (trx) => {
    const plantId = await ownRulePlant(trx, userId, ruleId);
    const rule = await trx
      .updateTable('care_rules')
      .set(fields)
      .where('id', '=', ruleId)
      .returning(RULE_COLUMNS)
      .executeTakeFirstOrThrow();
    await syncPlantTasks(trx, userId, plantId, { today, prune: true });
    return rule;
  });
}

/** Deletes a rule of the user's own plant; upcoming tasks follow, done ones stay. */
export async function deleteCareRule(
  db: Db,
  userId: string,
  ruleId: string,
  today: string,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const plantId = await ownRulePlant(trx, userId, ruleId);
    await trx.deleteFrom('care_rules').where('id', '=', ruleId).execute();
    await syncPlantTasks(trx, userId, plantId, { today, prune: true });
  });
}

/** The plant of a rule the user may change (their own plant's), locked. */
async function ownRulePlant(trx: Trx, userId: string, ruleId: string): Promise<string> {
  const rule = await trx
    .selectFrom('care_rules')
    .select('plant_id')
    .where('id', '=', ruleId)
    .executeTakeFirst();
  if (!rule) throw notFound();
  await ownPlant(trx, userId, rule.plant_id);
  return rule.plant_id;
}
