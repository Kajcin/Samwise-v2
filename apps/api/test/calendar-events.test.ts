// What a task's calendar event says. Port of ../Samwise/supabase/functions/_shared/tasks.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Task } from '@samwise/shared';
import { formatLocation, toEventTask } from '../src/calendar/events.js';
import { TASK_LABELS } from '../src/calendar/google.js';

const HERBS = '00000000-0000-0000-0000-00000000000a';
const SHADE = '00000000-0000-0000-0000-00000000000b';
const base: Task = {
  id: '00000000-0000-0000-0000-000000000001',
  plant_id: null,
  due_date: '2026-11-20',
  due_until: null,
  task_type: 'harvest',
  completed_at: null,
  plant: null,
  places: [],
};
const place = (bedId: string, bed: string, row: number, col: number, cultivar?: string) => ({
  cell_row: row,
  cell_col: col,
  bed: { id: bedId, name: bed },
  cultivar: cultivar ? { id: '00000000-0000-0000-0000-0000000000c1', name: cultivar } : null,
});

describe('toEventTask', () => {
  it('adds the plant and its place for generated tasks', () => {
    const task = toEventTask(
      { ...base, plant: { name: 'Tomato', name_cs: null }, places: [place(HERBS, 'Herbs', 0, 1)] },
      'evt-1',
    );
    expect(task).toEqual({
      task_id: base.id,
      due_date: '2026-11-20',
      due_until: null,
      task_type: 'harvest',
      completed_at: null,
      google_calendar_event_id: 'evt-1',
      plant_name: 'Tomato',
      plant_count: 1,
      location: 'Herbs: row 1 col 2',
      language: 'en',
    });
  });

  it('lists every place of a task covering several plants, in order, a line per bed', () => {
    const task = toEventTask(
      {
        ...base,
        plant: { name: 'Lungwort', name_cs: null },
        places: [
          place(SHADE, 'Shade', 0, 0),
          place(HERBS, 'Herbs', 2, 1),
          place(HERBS, 'Herbs', 0, 3),
        ],
      },
      null,
    );
    expect(task.plant_count).toBe(3);
    expect(task.location).toBe('Herbs: row 1 col 4; row 3 col 2\nShade: row 1 col 1');
  });

  it('names each cell’s cultivar after it', () => {
    const task = toEventTask(
      {
        ...base,
        places: [place(HERBS, 'Herbs', 0, 0, 'Hidcote'), place(HERBS, 'Herbs', 0, 1)],
      },
      null,
      'cs',
    );
    expect(task.location).toBe('Herbs: řádek 1, sloupec 1 (Hidcote); řádek 1, sloupec 2');
  });

  it('keeps two beds of the same name on lines of their own', () => {
    const task = toEventTask(
      { ...base, places: [place(SHADE, 'Herbs', 0, 0), place(HERBS, 'Herbs', 1, 1)] },
      null,
    );
    expect(task.location).toBe('Herbs: row 2 col 2\nHerbs: row 1 col 1');
  });

  it('writes Czech plant names and places for Czech users', () => {
    const places = [place(HERBS, 'Záhon', 2, 0)];

    const task = toEventTask(
      { ...base, plant: { name: 'Tomato', name_cs: 'Rajče' }, places },
      null,
      'cs',
    );
    expect([task.plant_name, task.location, task.language]).toEqual([
      'Rajče',
      'Záhon: řádek 3, sloupec 1',
      'cs',
    ]);

    // A user's own plant has no Czech name: its name is used as typed.
    const own = toEventTask(
      { ...base, plant: { name: 'Chilli', name_cs: null }, places },
      null,
      'cs',
    );
    expect(own.plant_name).toBe('Chilli');
  });

  it('leaves plant and place empty for manual tasks', () => {
    const task = toEventTask(base, null);
    expect(task.plant_name).toBeNull();
    expect(task.location).toBeNull();
  });
});

// The app (apps/web/src/i18n/*.json) and the calendar events must name tasks and places alike.
it("event texts match the app's translations", () => {
  for (const lang of ['en', 'cs'] as const) {
    const app = JSON.parse(
      readFileSync(new URL(`../../web/src/i18n/${lang}.json`, import.meta.url), 'utf8'),
    );
    expect(TASK_LABELS[lang], `${lang} task types`).toEqual(app.taskTypes);
    const location =
      'Herbs: ' + (app.tasks.cell as string).replace('{row}', '1').replace('{col}', '2');
    expect(formatLocation('Herbs', 1, 2, lang), `${lang} location`).toBe(location);
  }
});
