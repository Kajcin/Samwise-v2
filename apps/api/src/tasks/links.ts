import type { Transaction } from 'kysely';
import { queueTaskEvents } from '../calendar/outbox.js';
import type { Database } from '../db/schema.js';

type Trx = Transaction<Database>;

/**
 * Deletes generated tasks (plant_id set) among `taskIds` that no longer cover any planting.
 * Call it after deleting task_plantings rows; it does what the old trigger
 * delete_task_without_plantings did. Completed tasks go too once nothing links them.
 * Every one of `taskIds` lost places, so all their calendar events are queued: deleted
 * for the tasks that go, updated for the rest.
 */
export async function deleteTasksWithoutPlantings(trx: Trx, taskIds: string[]): Promise<void> {
  if (taskIds.length === 0) return;
  await queueTaskEvents(trx, taskIds);
  await trx
    .deleteFrom('tasks')
    .where('id', 'in', taskIds)
    .where('plant_id', 'is not', null)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(selectFrom('task_plantings').select('task_id').whereRef('task_id', '=', 'tasks.id')),
      ),
    )
    .execute();
}

/**
 * Taking a planting out: it leaves its unfinished tasks (completed ones keep it, as
 * history), and a generated task it was the last planting of goes.
 * Port of the old trigger clear_tasks_for_removed_planting (its sync part is the caller's).
 */
export async function detachPlantingFromOpenTasks(trx: Trx, plantingId: string): Promise<void> {
  const open = await trx
    .selectFrom('task_plantings')
    .innerJoin('tasks', 'tasks.id', 'task_plantings.task_id')
    .select('tasks.id')
    .where('task_plantings.planting_id', '=', plantingId)
    .where('tasks.completed_at', 'is', null)
    .execute();
  const taskIds = open.map((t) => t.id);
  if (taskIds.length === 0) return;
  await trx
    .deleteFrom('task_plantings')
    .where('planting_id', '=', plantingId)
    .where('task_id', 'in', taskIds)
    .execute();
  await deleteTasksWithoutPlantings(trx, taskIds);
}
