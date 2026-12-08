import { describe, it, expect } from 'vitest';
// Port of the Angular app's tasks/task.service.spec.ts (its filters).
import { filterTasks, isOverdue, type Task } from './task-api';
import { filterByStatus, groupByBedSummary } from './task-agenda';

function task(overrides: Partial<Task>): Task {
  return {
    id: 'x',
    plant_id: null,
    task_type: 'harvest',
    due_date: '2026-08-20',
    due_until: null,
    completed_at: null,
    plant: null,
    places: [],
    ...overrides,
  };
}

describe('filterTasks', () => {
  const inHerbs = {
    plant: { name: 'Basil', name_cs: null },
    places: [{ cell_row: 0, cell_col: 0, bed: { id: 'bed-1', name: 'Herbs' }, cultivar: null }],
  };
  const inVeg = {
    plant: { name: 'Tomato', name_cs: null },
    places: [{ cell_row: 1, cell_col: 1, bed: { id: 'bed-2', name: 'Veg' }, cultivar: null }],
  };
  const tasks = [
    task({ id: '1', task_type: 'harvest', ...inHerbs }),
    task({ id: '2', task_type: 'fertilize', ...inVeg }),
    task({ id: '3', task_type: 'fertilize', completed_at: '2026-08-26T00:00:00Z' }),
  ];

  it('returns all tasks when no filter given', () => {
    expect(filterTasks(tasks, {})).toEqual(tasks);
  });

  it('filters by task_type', () => {
    expect(filterTasks(tasks, { taskType: 'fertilize' }).map((t) => t.id)).toEqual(['2', '3']);
  });

  it('filters by bed, which excludes manual tasks', () => {
    expect(filterTasks(tasks, { bedId: 'bed-1' }).map((t) => t.id)).toEqual(['1']);
  });

  it('combines filters', () => {
    expect(filterTasks(tasks, { taskType: 'fertilize', bedId: 'bed-2' }).map((t) => t.id)).toEqual([
      '2',
    ]);
  });

  it('finds a task covering plants in several beds under each of them', () => {
    const shared = task({
      id: '3',
      places: [...inHerbs.places, ...inVeg.places],
      plant: inHerbs.plant,
    });
    expect(filterTasks([shared], { bedId: 'bed-1' }).length).toBe(1);
    expect(filterTasks([shared], { bedId: 'bed-2' }).length).toBe(1);
  });
});

describe('isOverdue', () => {
  const today = new Date(2026, 7, 19, 18, 0); // late afternoon must not matter

  it('is true for an unfinished task due before today', () => {
    expect(isOverdue(task({ due_date: '2026-08-18' }), today)).toBe(true);
  });

  it('counts a month-long task as overdue only after its month', () => {
    const july = { due_date: '2026-08-01', due_until: '2026-08-31' };
    expect(isOverdue(task(july), today)).toBe(false); // 19 August: still under way
    expect(isOverdue(task(july), new Date(2026, 8, 1))).toBe(true);
  });

  it('is false for a task due today or later', () => {
    expect(isOverdue(task({ due_date: '2026-08-19' }), today)).toBe(false);
    expect(isOverdue(task({ due_date: '2026-08-25' }), today)).toBe(false);
  });

  it('is false for a completed task', () => {
    expect(
      isOverdue(task({ due_date: '2026-08-01', completed_at: '2026-08-02T10:00:00Z' }), today),
    ).toBe(false);
  });
});
