// Queuing tasks whose Google Calendar event must catch up (migration 0004). Call these in
// the same transaction as the change, so a change is queued exactly when it's committed;
// the calendar worker (sync.ts) does the rest. They do nothing for users without a
// working calendar connection. Together they replace the old tasks webhook triggers.
import type { Expression, ExpressionBuilder, Kysely, SqlBool } from 'kysely';
import type { Database } from '../db/schema.js';

type TaskFilter = (eb: ExpressionBuilder<Database, 'tasks'>) => Expression<SqlBool>;

async function queue(db: Kysely<Database>, filter: TaskFilter): Promise<void> {
  await db
    .insertInto('calendar_outbox')
    .columns(['task_id', 'user_id', 'event_id'])
    .expression(
      db
        .selectFrom('tasks')
        .select(['tasks.id', 'tasks.user_id', 'tasks.google_calendar_event_id'])
        .where(filter)
        .where(({ exists, selectFrom }) =>
          exists(
            selectFrom('calendar_credentials')
              .select('calendar_credentials.user_id')
              .whereRef('calendar_credentials.user_id', '=', 'tasks.user_id')
              .where('calendar_credentials.disconnected_reason', 'is', null),
          ),
        ),
    )
    .onConflict((oc) =>
      oc.column('task_id').doUpdateSet((eb) => ({
        event_id: eb.ref('excluded.event_id'),
        revision: eb.fn('nextval', [eb.val('calendar_outbox_revision_seq')]),
        attempts: 0,
        next_attempt_at: eb.fn('now'),
        last_error: null,
      })),
    )
    .execute();
}

/**
 * Queues these tasks' events. Call it after creating or changing tasks, and before
 * deleting them: the queue keeps each task's event id, to delete the event once the task
 * is gone.
 */
export async function queueTaskEvents(
  db: Kysely<Database>,
  taskIds: readonly string[],
): Promise<void> {
  if (taskIds.length === 0) return;
  await queue(db, (eb) => eb('tasks.id', 'in', taskIds));
}

/**
 * Queues the events of the user's tasks still to come (due today or later, or due during a
 * period not over yet), narrowed by `where`: what a rename or a move changes the text of.
 * Past events keep the texts they had, as before.
 */
export async function queueUpcomingTaskEvents(
  db: Kysely<Database>,
  userId: string,
  today: string,
  where?: TaskFilter,
): Promise<void> {
  await queue(db, (eb) =>
    eb.and([
      eb('tasks.user_id', '=', userId),
      eb(eb.fn.coalesce('tasks.due_until', 'tasks.due_date'), '>=', today),
      ...(where ? [where(eb)] : []),
    ]),
  );
}

/** Tasks linked to the active plantings of a bed (its name or places are in their events). */
export function inBed(bedId: string): TaskFilter {
  return (eb) =>
    eb(
      'tasks.id',
      'in',
      eb
        .selectFrom('task_plantings')
        .innerJoin('plantings', 'plantings.id', 'task_plantings.planting_id')
        .select('task_plantings.task_id')
        .where('plantings.bed_id', '=', bedId)
        .where('plantings.status', '=', 'active'),
    );
}

/** Tasks linked to a planting (its cultivar is in their events). */
export function ofPlanting(plantingId: string): TaskFilter {
  return (eb) =>
    eb(
      'tasks.id',
      'in',
      eb
        .selectFrom('task_plantings')
        .select('task_plantings.task_id')
        .where('task_plantings.planting_id', '=', plantingId),
    );
}

/** Tasks linked to the plantings of a cultivar (its name is in their events). */
export function ofCultivar(cultivarId: string): TaskFilter {
  return (eb) =>
    eb(
      'tasks.id',
      'in',
      eb
        .selectFrom('task_plantings')
        .innerJoin('plantings', 'plantings.id', 'task_plantings.planting_id')
        .select('task_plantings.task_id')
        .where('plantings.cultivar_id', '=', cultivarId),
    );
}
