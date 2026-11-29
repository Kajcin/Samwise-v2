// The user's tasks (the API's /api/tasks), and filtering them. Ported from the Angular
// app's tasks/task.service.ts.
import type { Task, TaskPlace, TaskType } from '@samwise/shared';
import { api, query } from '../core/api';
import { addDays, toIsoDate } from '../core/dates';

export type { Task, TaskPlace };

export const taskApi = {
  /** All tasks by due date, with their plant and places. */
  listAll: () => api.get<Task[]>('/api/tasks'),
  /** Unfinished tasks due within `days` days of `today` (local), overdue ones included. */
  listUpcoming: (days: number, today: Date = new Date()) =>
    api.get<Task[]>(
      `/api/tasks${query({ status: 'open', until: toIsoDate(addDays(today, days)) })}`,
    ),
  markComplete: (taskId: string) => api.patch<Task>(`/api/tasks/${taskId}`, { completed: true }),
  markIncomplete: (taskId: string) => api.patch<Task>(`/api/tasks/${taskId}`, { completed: false }),
  addManualTask: (taskType: TaskType, dueDate: string) =>
    api.post<Task>('/api/tasks', { task_type: taskType, due_date: dueDate }),
};

/** The task's places: by bed (beds of the same name kept apart), then row, then column. */
export function taskPlaces(task: Pick<Task, 'places'>): TaskPlace[] {
  return [...task.places].sort(
    (a, b) =>
      a.bed.name.localeCompare(b.bed.name) ||
      a.bed.id.localeCompare(b.bed.id) ||
      a.cell_row - b.cell_row ||
      a.cell_col - b.cell_col,
  );
}

export interface TaskFilter {
  taskType?: TaskType;
  bedId?: string;
}

export function filterTasks<T extends Task>(tasks: T[], filter: TaskFilter): T[] {
  return tasks.filter((t) => {
    if (filter.taskType && t.task_type !== filter.taskType) return false;
    if (filter.bedId && !taskPlaces(t).some((p) => p.bed.id === filter.bedId)) return false;
    return true;
  });
}

/** Not done, and its day (or, for a month-long task, its whole month) is over. */
export function isOverdue(
  task: Pick<Task, 'completed_at' | 'due_date' | 'due_until'>,
  today: Date = new Date(),
): boolean {
  return !task.completed_at && (task.due_until ?? task.due_date) < toIsoDate(today);
}
