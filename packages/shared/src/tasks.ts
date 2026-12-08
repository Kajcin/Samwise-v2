import { z } from 'zod';
import { TASK_TYPES } from './catalog.js';

/** Where one of a task's plants grows. */
export const taskPlace = z.object({
  cell_row: z.number().int(),
  cell_col: z.number().int(),
  bed: z.object({ id: z.guid(), name: z.string() }),
  /** The planting's cultivar, if it names one. */
  cultivar: z.object({ id: z.guid(), name: z.string() }).nullable(),
});
export type TaskPlace = z.infer<typeof taskPlace>;

/**
 * A task with its plant and the places it covers: one generated task can cover several
 * plantings of the same plant. Manual tasks have neither.
 */
export const task = z.object({
  id: z.guid(),
  /** The plant of a generated task; null for a manual task. */
  plant_id: z.guid().nullable(),
  task_type: z.enum(TASK_TYPES),
  /** YYYY-MM-DD */
  due_date: z.iso.date(),
  /** The last day of a task due during a period (a month or its half); null for one day. */
  due_until: z.iso.date().nullable(),
  /** ISO timestamp; null while not done. */
  completed_at: z.string().nullable(),
  /** name_cs: the Czech name of a built-in plant. */
  plant: z.object({ name: z.string(), name_cs: z.string().nullable() }).nullable(),
  /** By bed name, then row, then column. Places of completed tasks stay as history. */
  places: z.array(taskPlace),
});
export type Task = z.infer<typeof task>;

export const listTasksQuery = z.object({
  /** open: only tasks not done yet. */
  status: z.enum(['all', 'open']).default('all'),
  /** Only tasks due on or before this day. */
  until: z.iso.date().optional(),
});

export const createTaskBody = z.object({
  task_type: z.enum(TASK_TYPES),
  due_date: z.iso.date(),
});

export const updateTaskBody = z.object({
  completed: z.boolean(),
});
