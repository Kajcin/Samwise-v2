// A plant's generated tasks, kept in line with its active plantings and care rules.
// Port of the old SQL functions desired_plant_tasks and sync_plant_tasks (migration 0019).
//
// One task per user, plant, task type and day; task_plantings lists the plantings it
// covers. Repeating rules count from the plant's earliest active planting, so all its
// plantings share one schedule; one-off and yearly rules give each planting its own dates,
// and plantings whose dates fall together share the task.
import type { Transaction } from 'kysely';
import { queueTaskEvents } from '../calendar/outbox.js';
import type { Database } from '../db/schema.js';
import { deleteTasksWithoutPlantings } from './links.js';
import { rulePeriods } from './periods.js';

type Trx = Transaction<Database>;

export interface SyncOptions {
  /** Today, YYYY-MM-DD (see utcToday). */
  today: string;
  /**
   * Also detach plantings from upcoming unfinished tasks they no longer have, and drop
   * generated tasks left without plantings. Off for the nightly top-up, which only adds.
   */
  prune: boolean;
}

interface DesiredTask {
  task_type: Database['tasks']['task_type'];
  due_date: string;
  due_until: string | null;
  planting_id: string;
}

const key = (taskType: string, dueDate: string) => `${taskType}|${dueDate}`;

/** The tasks the plant's active plantings and care rules call for, from today on. */
async function desiredPlantTasks(
  trx: Trx,
  userId: string,
  plantId: string,
  today: string,
): Promise<DesiredTask[]> {
  const plantings = await trx
    .selectFrom('plantings')
    .select(['id', 'planted_date'])
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .where('status', '=', 'active')
    .orderBy('planted_date')
    .orderBy('id')
    .execute();
  if (plantings.length === 0) return [];

  const [plant, rules] = await Promise.all([
    trx
      .selectFrom('plants_catalog')
      .select(['harvest_months', 'flowering_months'])
      .where('id', '=', plantId)
      .executeTakeFirstOrThrow(),
    trx
      .selectFrom('care_rules')
      .select([
        'task_type',
        'timing_type',
        'offset_days',
        'recurrence_days',
        'month',
        'month_part',
        'months',
        'season',
      ])
      .where('plant_id', '=', plantId)
      .orderBy('id')
      .execute(),
  ]);

  const firstPlanted = plantings[0]!.planted_date;
  const desired: DesiredTask[] = [];
  for (const planting of plantings) {
    for (const rule of rules) {
      const anchor = rule.timing_type === 'recurring' ? firstPlanted : planting.planted_date;
      for (const period of rulePeriods(rule, plant, anchor, today)) {
        desired.push({ task_type: rule.task_type, ...period, planting_id: planting.id });
      }
    }
  }
  return desired;
}

/**
 * Brings a plant's generated tasks in line with its active plantings and care rules.
 * Called when a planting is added or taken out, when care rules change, when the plant's
 * seasons change (if a rule follows them), and nightly (adding only). Completed tasks are
 * never changed; past tasks aren't pruned.
 */
export async function syncPlantTasks(
  trx: Trx,
  userId: string,
  plantId: string,
  options: SyncOptions,
): Promise<void> {
  const desired = await desiredPlantTasks(trx, userId, plantId, options.today);

  // 1. Missing tasks. A task already on that day (even a completed one) stands.
  const newTasks = new Map<string, DesiredTask>();
  for (const d of desired) {
    const k = key(d.task_type, d.due_date);
    if (!newTasks.has(k)) newTasks.set(k, d);
  }
  // Calendar events to create or update: new tasks, and upcoming tasks whose places change.
  const changed = new Set<string>();
  if (newTasks.size > 0) {
    const inserted = await trx
      .insertInto('tasks')
      .values(
        [...newTasks.values()].map((d) => ({
          user_id: userId,
          plant_id: plantId,
          task_type: d.task_type,
          due_date: d.due_date,
          due_until: d.due_until,
        })),
      )
      .onConflict((oc) =>
        oc
          .columns(['user_id', 'plant_id', 'task_type', 'due_date'])
          .where('plant_id', 'is not', null)
          .doNothing(),
      )
      .returning('id') // only the rows inserted
      .execute();
    for (const t of inserted) changed.add(t.id);
  }

  // 2. Every unfinished task links the plantings it covers.
  const open = await trx
    .selectFrom('tasks')
    .select(['id', 'task_type', 'due_date', 'due_until'])
    .where('user_id', '=', userId)
    .where('plant_id', '=', plantId)
    .where('completed_at', 'is', null)
    .execute();
  const openByKey = new Map(open.map((t) => [key(t.task_type, t.due_date), t.id]));
  const upcoming = new Set(
    open.filter((t) => (t.due_until ?? t.due_date) >= options.today).map((t) => t.id),
  );
  const links = desired.flatMap((d) => {
    const taskId = openByKey.get(key(d.task_type, d.due_date));
    return taskId ? [{ task_id: taskId, planting_id: d.planting_id }] : [];
  });
  if (links.length > 0) {
    const added = await trx
      .insertInto('task_plantings')
      .values(links)
      .onConflict((oc) => oc.doNothing())
      .returning('task_id') // only the links added
      .execute();
    for (const l of added) if (upcoming.has(l.task_id)) changed.add(l.task_id);
  }

  // 3. Upcoming unfinished tasks let go of plantings that no longer have them.
  if (options.prune) {
    const wanted = new Set(desired.map((d) => `${key(d.task_type, d.due_date)}|${d.planting_id}`));
    const existing = await trx
      .selectFrom('task_plantings')
      .innerJoin('tasks', 'tasks.id', 'task_plantings.task_id')
      .select([
        'task_plantings.task_id',
        'task_plantings.planting_id',
        'tasks.task_type',
        'tasks.due_date',
        'tasks.due_until',
      ])
      .where('tasks.user_id', '=', userId)
      .where('tasks.plant_id', '=', plantId)
      .where('tasks.completed_at', 'is', null)
      .execute();
    const stale = existing.filter(
      (l) =>
        (l.due_until ?? l.due_date) >= options.today &&
        !wanted.has(`${key(l.task_type, l.due_date)}|${l.planting_id}`),
    );
    for (const l of stale) {
      await trx
        .deleteFrom('task_plantings')
        .where('task_id', '=', l.task_id)
        .where('planting_id', '=', l.planting_id)
        .execute();
    }
    // Queues the events of these tasks too (deleting those left without plantings).
    await deleteTasksWithoutPlantings(trx, [...new Set(stale.map((l) => l.task_id))]);
  }
  await queueTaskEvents(trx, [...changed]);
}
