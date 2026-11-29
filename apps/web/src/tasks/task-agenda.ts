// The task agenda's filters. Ported from the Angular app's task-agenda.component.ts.
import type { Bed } from '@samwise/shared';
import type { Task } from './task-api';

export type StatusFilter = 'todo' | 'done' | 'all';

export function filterByStatus<T extends Task>(tasks: T[], status: StatusFilter): T[] {
  if (status === 'all') return tasks;
  return tasks.filter((t) => (status === 'done') === !!t.completed_at);
}

export interface BedSummary {
  bed: Bed;
  plantingCount: number;
}

/** The dashboard's beds, each with how many plants grow in it. */
export function groupByBedSummary(
  beds: Bed[],
  activePlantingCounts: Map<string, number>,
): BedSummary[] {
  return beds.map((bed) => ({ bed, plantingCount: activePlantingCounts.get(bed.id) ?? 0 }));
}
