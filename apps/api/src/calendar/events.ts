// What a task's calendar event says. Port of the old Edge Functions' _shared/tasks.ts.
import type { Task, TaskPlace } from '@samwise/shared';
import type { EventTask, Language } from './google.js';

/**
 * The place of a task, as the app writes it ("{bed}: " and tasks.cell in the i18n files):
 * "Herbs: row 1 col 2" / "Herbs: řádek 1, sloupec 2", 1-based.
 */
export function formatLocation(bed: string, row: number, col: number, language: Language): string {
  return `${bed}: ${formatCell(row, col, language)}`;
}

/** A cell as the app writes it (tasks.cell): "row 1 col 2" / "řádek 1, sloupec 2". */
function formatCell(row: number, col: number, language: Language): string {
  return language === 'cs' ? `řádek ${row}, sloupec ${col}` : `row ${row} col ${col}`;
}

/**
 * The places one line per bed, as the app shows them, each cell's cultivar after it:
 * "Herbs: row 1 col 4 (Hidcote); row 3 col 2".
 */
function formatPlaces(places: TaskPlace[], language: Language): string {
  const lines: { bedId: string; bed: string; cells: string[] }[] = [];
  for (const p of places) {
    const cultivar = p.cultivar ? ` (${p.cultivar.name})` : '';
    const cell = formatCell(p.cell_row + 1, p.cell_col + 1, language) + cultivar;
    const last = lines[lines.length - 1];
    if (last?.bedId === p.bed.id) last.cells.push(cell);
    else lines.push({ bedId: p.bed.id, bed: p.bed.name, cells: [cell] });
  }
  return lines.map((line) => `${line.bed}: ${line.cells.join('; ')}`).join('\n');
}

/** By bed name (beds of the same name kept apart), then row, then column. */
function sortPlaces(places: TaskPlace[]): TaskPlace[] {
  return [...places].sort(
    (a, b) =>
      a.bed.name.localeCompare(b.bed.name) ||
      a.bed.id.localeCompare(b.bed.id) ||
      a.cell_row - b.cell_row ||
      a.cell_col - b.cell_col,
  );
}

/** The event fields for a task, in the user's language; each bed's places on a line. */
export function toEventTask(
  task: Task,
  eventId: string | null,
  language: Language = 'en',
): EventTask {
  const places = sortPlaces(task.places);
  return {
    task_id: task.id,
    due_date: task.due_date,
    due_until: task.due_until,
    task_type: task.task_type,
    completed_at: task.completed_at,
    google_calendar_event_id: eventId,
    plant_name: task.plant ? (language === 'cs' && task.plant.name_cs) || task.plant.name : null,
    plant_count: places.length,
    location: places.length ? formatPlaces(places, language) : null,
    language,
  };
}
