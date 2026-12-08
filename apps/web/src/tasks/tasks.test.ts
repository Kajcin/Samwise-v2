// The task agenda, the dashboard and the task text. Ports of the Angular app's
// task-agenda, dashboard and task-text specs, with the API faked behind fetch.
import type { Bed, Task } from '@samwise/shared';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, toIsoDate } from '../core/dates';
import { i18n, useLang } from '../i18n';
import { fakeApi, mountPage, reply, settle, type Endpoint } from '../test-utils';
import DashboardView from './DashboardView.vue';
import { filterByStatus, groupByBedSummary } from './task-agenda';
import TaskAgendaView from './TaskAgendaView.vue';
import TaskText from './TaskText.vue';

const today = toIsoDate(new Date());
const day = (offset: number) => toIsoDate(addDays(new Date(), offset));

function task(overrides: Partial<Task>): Task {
  return {
    id: 'x',
    plant_id: null,
    task_type: 'harvest',
    due_date: today,
    due_until: null,
    completed_at: null,
    plant: null,
    places: [],
    ...overrides,
  };
}
const herbs = { id: 'b1', name: 'Herbs' };
const veg = { id: 'b2', name: 'Veg' };
const basilInHerbs = {
  plant_id: 'basil',
  plant: { name: 'Basil', name_cs: 'Bazalka' },
  places: [{ cell_row: 0, cell_col: 1, bed: herbs, cultivar: null }],
};
const tomatoInVeg = {
  plant_id: 'tomato',
  plant: { name: 'Tomato', name_cs: null },
  places: [{ cell_row: 1, cell_col: 0, bed: veg, cultivar: null }],
};
const beds: Bed[] = [
  { ...herbs, rows: 2, cols: 2, gaps: [] },
  { ...veg, rows: 1, cols: 3, gaps: [[0, 2]] },
];

afterEach(() => {
  vi.unstubAllGlobals();
  useLang('en');
  document.body.innerHTML = '';
});

describe('filterByStatus and groupByBedSummary', () => {
  it('keep unfinished tasks for "todo", finished for "done", everything for "all"', () => {
    const all = [task({ id: 'a' }), task({ id: 'done', completed_at: '2026-11-20T10:00:00Z' })];
    expect(filterByStatus(all, 'todo').map((t) => t.id)).toEqual(['a']);
    expect(filterByStatus(all, 'done').map((t) => t.id)).toEqual(['done']);
    expect(filterByStatus(all, 'all')).toHaveLength(2);
  });

  it('count active plantings per bed, 0 for a bed with none', () => {
    expect(groupByBedSummary(beds, new Map([['b1', 3]]))).toEqual([
      { bed: beds[0], plantingCount: 3 },
      { bed: beds[1], plantingCount: 0 },
    ]);
  });
});

describe('TaskText', () => {
  const basil = task({
    ...basilInHerbs,
    places: [
      { cell_row: 1, cell_col: 1, bed: { id: 'b1', name: 'bylinková spirála' }, cultivar: null },
    ],
  });
  const render = (t: Task, done = false) => {
    useLang('cs');
    const wrapper = mount(TaskText, { props: { task: t, done }, global: { plugins: [i18n] } });
    return { wrapper, text: wrapper.text().replace(/\s+/g, ' ').trim() };
  };

  it('shows the plant in bold and the bed in italics: "type — plant (bed: cell)"', () => {
    const { wrapper, text } = render(basil);
    expect(text).toBe('Sklizeň — Bazalka (bylinková spirála: řádek 2, sloupec 2)');
    expect(wrapper.find('strong.task-plant').text()).toBe('Bazalka');
    expect(wrapper.find('small.task-places em.task-bed').text()).toBe('bylinková spirála');
  });

  it('counts the plants of a shared task and names each bed once, before its cells', () => {
    const { wrapper, text } = render({
      ...basil,
      places: [
        ...basil.places,
        { cell_row: 0, cell_col: 0, bed: { id: 'b2', name: 'okrasné bylinky' }, cultivar: null },
        { cell_row: 2, cell_col: 0, bed: { id: 'b1', name: 'bylinková spirála' }, cultivar: null },
      ],
    });
    expect(text).toBe(
      'Sklizeň — Bazalka (3×: bylinková spirála: řádek 2, sloupec 2; řádek 3, sloupec 1; okrasné bylinky: řádek 1, sloupec 1)',
    );
    expect(wrapper.findAll('em.task-bed').map((e) => e.text())).toEqual([
      'bylinková spirála',
      'okrasné bylinky',
    ]);
  });

  it('shows a manual task by its type alone', () => {
    const { wrapper, text } = render(task({}));
    expect(text).toBe('Sklizeň');
    expect(wrapper.find('strong, small').exists()).toBe(false);
  });

  it('strikes out a done task, but not its place', () => {
    const { wrapper } = render(basil, true);
    expect(wrapper.find('s').text().replace(/\s+/g, ' ')).toBe('Sklizeň — Bazalka');
    expect(wrapper.find('s small').exists()).toBe(false);
  });
});

describe('TaskAgendaView', () => {
  const all = [
    task({ id: 'a', task_type: 'harvest', due_date: day(-2), ...basilInHerbs }),
    task({ id: 'b', task_type: 'fertilize', due_date: day(3), ...tomatoInVeg }),
    task({ id: 'c', task_type: 'prune', due_date: day(3) }),
    task({
      id: 'done',
      task_type: 'mulch',
      due_date: day(-5),
      completed_at: '2026-11-20T10:00:00Z',
    }),
  ];

  async function render(extra: Record<string, Endpoint> = {}) {
    const state = { tasks: [...all] };
    const api = fakeApi({ 'GET /api/tasks': () => state.tasks, 'GET /api/beds': beds, ...extra });
    const { wrapper } = await mountPage(TaskAgendaView, {
      user: { id: 'me', email: 'a@example.com' },
    });
    return { wrapper, api, state };
  }
  const shown = (w: VueWrapper) => w.findAll('li.task').map((li) => li.attributes('data-id'));

  it('shows unfinished tasks grouped by due date, the overdue ones marked', async () => {
    const { wrapper } = await render();
    expect(shown(wrapper)).toEqual(['a', 'b', 'c']);
    expect(wrapper.findAll('section.day')).toHaveLength(2);
    expect(wrapper.find('li.task[data-id=a]').text()).toContain('Overdue');
    expect(wrapper.find('li.task[data-id=b]').text()).not.toContain('Overdue');
  });

  it('filters by type, bed and status', async () => {
    const { wrapper } = await render();
    await wrapper.find('#filter-type').setValue('fertilize');
    expect(shown(wrapper)).toEqual(['b']);
    await wrapper.find('#filter-type').setValue('');
    await wrapper.find('#filter-bed').setValue('b1');
    expect(shown(wrapper)).toEqual(['a']);
    await wrapper.find('#filter-bed').setValue('');
    await wrapper.find('#filter-status').setValue('done');
    expect(shown(wrapper)).toEqual(['done']);
    await wrapper.find('#filter-status').setValue('all');
    expect(shown(wrapper)).toHaveLength(4);
  });

  it('marks a task done, and undoes it', async () => {
    const { wrapper, api, state } = await render({
      'PATCH /api/tasks/:id': ({ path, body }) => {
        const id = path.split('/').pop();
        const done = (body as { completed: boolean }).completed;
        state.tasks = state.tasks.map((t) =>
          t.id === id ? { ...t, completed_at: done ? '2026-11-29T10:00:00Z' : null } : t,
        );
        return state.tasks.find((t) => t.id === id);
      },
    });
    await wrapper.find('li.task[data-id=b] button').trigger('click');
    await settle();
    expect(api.callsTo('PATCH /api/tasks/:id')[0]).toMatchObject({
      path: '/api/tasks/b',
      body: { completed: true },
    });
    expect(shown(wrapper)).toEqual(['a', 'c']);

    await wrapper.find('#filter-status').setValue('done');
    await wrapper.find('li.task[data-id=b] button').trigger('click');
    await settle();
    expect(api.callsTo('PATCH /api/tasks/:id')[1]!.body).toEqual({ completed: false });
  });

  it('adds a manual task in a dialog, and needs a due date', async () => {
    const { wrapper, api } = await render({ 'POST /api/tasks': task({ id: 'new' }) });
    await wrapper.find('button.add-task-button').trigger('click');
    expect(wrapper.find('[role=dialog] .modal-title').text()).toBe('Add a task');
    await wrapper.find('#new-task-due').setValue('');
    await wrapper.find('form.add-task').trigger('submit');
    expect(wrapper.find('form.add-task [role=alert]').exists()).toBe(true);

    await wrapper.find('#new-task-type').setValue('mulch');
    await wrapper.find('#new-task-due').setValue('2026-12-24');
    await wrapper.find('form.add-task').trigger('submit');
    await settle();
    expect(api.callsTo('POST /api/tasks')[0]!.body).toEqual({
      task_type: 'mulch',
      due_date: '2026-12-24',
    });
    expect(wrapper.find('[role=dialog]').exists()).toBe(false);
  });

  it('closing the dialog drops the choice', async () => {
    const { wrapper } = await render();
    await wrapper.find('button.add-task-button').trigger('click');
    await wrapper.find('#new-task-type').setValue('mulch');
    await wrapper.find('button.close-dialog').trigger('click');
    await wrapper.find('button.add-task-button').trigger('click');
    expect((wrapper.find('#new-task-type').element as HTMLSelectElement).value).toBe('fertilize');
  });

  it('shows an error when loading fails', async () => {
    const { wrapper } = await render({ 'GET /api/tasks': reply(500, { error: 'internal_error' }) });
    expect(wrapper.find('[role=alert]').exists()).toBe(true);
  });
});

describe('DashboardView', () => {
  async function render(extra: Record<string, Endpoint> = {}) {
    const state = {
      tasks: [
        task({ id: 'late', due_date: day(-1), ...basilInHerbs }),
        task({ id: 'soon', task_type: 'prune', due_date: day(2) }),
      ],
    };
    const api = fakeApi({
      'GET /api/tasks': () => state.tasks,
      'GET /api/beds': beds,
      'GET /api/beds/:id/plantings': ({ path }) => (path.includes('b1') ? [{}, {}, {}] : []),
      ...extra,
    });
    const { wrapper } = await mountPage(DashboardView, {
      user: { id: 'me', email: 'a@example.com' },
    });
    return { wrapper, api, state };
  }

  it('lists overdue and upcoming tasks for the coming week, with their plant and place', async () => {
    const { wrapper, api } = await render();
    expect(api.callsTo('GET /api/tasks')[0]!.query).toEqual({ status: 'open', until: day(7) });
    const rows = wrapper.findAll('li.task');
    expect(rows[0]!.text()).toContain('Yesterday');
    expect(rows[0]!.text()).toContain('Overdue');
    expect(rows[0]!.text().replace(/\s+/g, ' ')).toContain('Harvest — Basil (Herbs: row 1 col 2)');
    expect(rows[1]!.text()).toContain('Prune');
  });

  it('removes a task from the list once it is marked done', async () => {
    const { wrapper, api, state } = await render({
      'PATCH /api/tasks/:id': () => {
        state.tasks = state.tasks.filter((t) => t.id !== 'late');
        return task({});
      },
    });
    await wrapper.find('li.task button').trigger('click');
    await settle();
    expect(api.callsTo('PATCH /api/tasks/:id')[0]!.path).toBe('/api/tasks/late');
    expect(wrapper.findAll('li.task')).toHaveLength(1);
  });

  it('summarises each bed with its planting count', async () => {
    const { wrapper } = await render();
    expect(
      wrapper.findAll('li.bed').map((li) => [li.find('a').text(), li.find('div').text()]),
    ).toEqual([
      ['Herbs', '3 of 4 cells planted'],
      ['Veg', '0 of 2 cells planted'],
    ]);
  });

  it('has friendly empty states', async () => {
    const { wrapper } = await render({ 'GET /api/tasks': [], 'GET /api/beds': [] });
    expect(wrapper.text()).toContain('Nothing to do in the next 7 days');
    const link = wrapper.find('a[href="/garden?newBed=1"]');
    expect(link.exists()).toBe(true);
  });

  it('shows an error when loading fails', async () => {
    const { wrapper } = await render({ 'GET /api/beds': reply(500, { error: 'internal_error' }) });
    expect(wrapper.find('[role=alert]').exists()).toBe(true);
  });
});
