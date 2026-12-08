// Task generation and the tasks API. Ports of ../Samwise/supabase/tests/sql/0004, 0005,
// 0012, 0013, 0019, 0020, 0021 (step 2), 0022 and 0023; their calendar parts move to
// phase 4. The clock is fixed at TODAY; dates are written as days from it, like the old
// tests did with current_date.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Planting, Task } from '@samwise/shared';
import { addDays } from '../src/dates.js';
import { runNightly, topUpTasks } from '../src/jobs/nightly.js';
import { createTestDb } from './db.js';
import { buildTestApp, resetUserData, signedInUser } from './helpers.js';

const db = createTestDb();
afterAll(() => db.destroy());
beforeEach(() => resetUserData(db));

// Not the 1st of a month: a year ahead from the 1st ends just before the month comes round
// again, which would hide next year's yearly task (the old test 0012 failed on the 1st).
const TODAY = '2027-04-10';
const NOW = new Date(`${TODAY}T08:00:00Z`);
const d = (days: number) => addDays(TODAY, days);
const app = buildTestApp({ db, now: () => NOW });

const TOMATO = 'a0000000-0000-0000-0000-000000000001'; // seed +0, transplant +21, fertilize /14, harvest +75
const PEPPER = 'a0000000-0000-0000-0000-000000000005'; // seed +0, transplant +28, fertilize /21, harvest +80
const MARIGOLD = 'a0000000-0000-0000-0000-000000000006';

type User = Awaited<ReturnType<typeof signedInUser>>;

function call(
  user: User,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({ method, url, cookies: user.cookies, ...(payload ? { payload } : {}) });
}

async function setUp(cols = 4) {
  const user = await signedInUser(db, 'owner@example.com', NOW);
  const bed = (await call(user, 'POST', '/api/beds', { name: 'Bed', rows: 1, cols })).json();
  let nextCol = 0;
  const plant = async (plantId: string, planted: string): Promise<Planting> => {
    const res = await call(user, 'POST', `/api/beds/${bed.id}/plantings`, {
      row: 0,
      col: nextCol++,
      plant_id: plantId,
      planted_date: planted,
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json();
  };
  const takeOut = async (planting: Planting) =>
    expect((await call(user, 'DELETE', `/api/plantings/${planting.id}`)).statusCode).toBe(204);
  const ownPlant = async (name: string, fields: object = {}) =>
    (await call(user, 'POST', '/api/plants', { name, ...fields })).json() as { id: string };
  const addRule = async (plantId: string, rule: object) => {
    const res = await call(user, 'POST', `/api/plants/${plantId}/care-rules`, rule);
    expect(res.statusCode, res.body).toBe(201);
    return res.json() as { id: string };
  };
  return { user, bed, plant, takeOut, ownPlant, addRule };
}

/** Due dates of a planting's tasks of a type, sorted. */
async function dueOf(planting: Planting, taskType: string): Promise<string[]> {
  const rows = await db
    .selectFrom('tasks')
    .innerJoin('task_plantings', 'task_plantings.task_id', 'tasks.id')
    .select('tasks.due_date')
    .where('task_plantings.planting_id', '=', planting.id)
    .where('tasks.task_type', '=', taskType as never)
    .orderBy('tasks.due_date')
    .execute();
  return rows.map((r) => r.due_date);
}

/** Periods (due..until) of a planting's tasks of a type. */
async function periodsOf(planting: Planting, taskType: string): Promise<string[]> {
  const rows = await db
    .selectFrom('tasks')
    .innerJoin('task_plantings', 'task_plantings.task_id', 'tasks.id')
    .select(['tasks.due_date', 'tasks.due_until'])
    .where('task_plantings.planting_id', '=', planting.id)
    .where('tasks.task_type', '=', taskType as never)
    .orderBy('tasks.due_date')
    .execute();
  return rows.map((r) => `${r.due_date}..${r.due_until}`);
}

/** A plant's unfinished tasks of a type as "days:plantings" (the old tests' tasks_of). */
async function openTasksOf(plantId: string, taskType: string): Promise<string> {
  const rows = await db
    .selectFrom('tasks')
    .leftJoin('task_plantings', 'task_plantings.task_id', 'tasks.id')
    .select(['tasks.due_date', (eb) => eb.fn.count<string>('task_plantings.planting_id').as('n')])
    .where('tasks.plant_id', '=', plantId)
    .where('tasks.task_type', '=', taskType as never)
    .where('tasks.completed_at', 'is', null)
    .groupBy(['tasks.id', 'tasks.due_date'])
    .orderBy('tasks.due_date')
    .execute();
  if (rows.length === 0) return '-';
  return rows.map((r) => `${daysFromToday(r.due_date)}:${r.n}`).join(' ');
}

const daysFromToday = (date: string) =>
  Math.round((Date.parse(date) - Date.parse(TODAY)) / 86_400_000);

async function complete(plantId: string, taskType: string, dueDate: string) {
  await db
    .updateTable('tasks')
    .set({ completed_at: NOW })
    .where('plant_id', '=', plantId)
    .where('task_type', '=', taskType as never)
    .where('due_date', '=', dueDate)
    .execute();
}

const countTasks = async () =>
  Number(
    (
      await db
        .selectFrom('tasks')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

// --- Old test 0004 ----------------------------------------------------------------------

describe('planting generates tasks (old test 0004)', () => {
  it('planted today: every one-off task, and repeating ones for 90 days', async () => {
    const { user, plant } = await setUp();
    const p = await plant(TOMATO, TODAY);
    expect(await dueOf(p, 'seed_start')).toEqual([d(0)]);
    expect(await dueOf(p, 'transplant')).toEqual([d(21)]);
    expect(await dueOf(p, 'harvest')).toEqual([d(75)]);
    expect(await dueOf(p, 'fertilize')).toEqual([14, 28, 42, 56, 70, 84].map(d));

    const tasks = await db.selectFrom('tasks').select(['user_id', 'completed_at']).execute();
    expect(tasks.every((t) => t.user_id === user.id && t.completed_at === null)).toBe(true);
  });

  it('recorded 30 days after planting: nothing in the past, the schedule anchored to the planting', async () => {
    const { plant } = await setUp();
    const p = await plant(TOMATO, d(-30));
    expect(await dueOf(p, 'seed_start')).toEqual([]);
    expect(await dueOf(p, 'transplant')).toEqual([]);
    expect(await dueOf(p, 'harvest')).toEqual([d(45)]);
    expect(await dueOf(p, 'fertilize')).toEqual([12, 26, 40, 54, 68, 82].map(d));
  });

  it('planned 30 days ahead: one-off tasks aren’t limited by the window, repeating ones are', async () => {
    const { plant } = await setUp();
    const p = await plant(PEPPER, d(30));
    expect(await dueOf(p, 'seed_start')).toEqual([d(30)]);
    expect(await dueOf(p, 'harvest')).toEqual([d(110)]);
    expect(await dueOf(p, 'fertilize')).toEqual([d(51), d(72)]);
  });

  it('taking a planting out deletes its unfinished tasks and keeps completed ones', async () => {
    const { plant, takeOut } = await setUp();
    const first = await plant(TOMATO, TODAY);
    const second = await plant(TOMATO, d(-30));
    await complete(TOMATO, 'seed_start', d(0));
    await takeOut(first);
    expect(
      (
        await db
          .selectFrom('tasks')
          .innerJoin('task_plantings', 'task_plantings.task_id', 'tasks.id')
          .select('tasks.task_type')
          .where('task_plantings.planting_id', '=', first.id)
          .execute()
      ).map((t) => t.task_type),
    ).toEqual(['seed_start']);
    expect(await dueOf(second, 'harvest')).toEqual([d(45)]);
  });
});

// --- Old test 0005 ----------------------------------------------------------------------

describe('the nightly top-up (old test 0005)', () => {
  it('refills the windows, keeps completed tasks, picks up new rules, skips removed plantings, idempotently', async () => {
    const { plant, takeOut, ownPlant, addRule } = await setUp();
    // A: planted 100 days ago; fertilizing on plant-days 112, 126, ... = today + 12, 26, ...
    const a = await plant(TOMATO, d(-100));
    // As if the window was made a while ago and reaches only today + 30; its first task done.
    await db
      .deleteFrom('tasks')
      .where('plant_id', '=', TOMATO)
      .where('task_type', '=', 'fertilize')
      .where('due_date', '>', d(30))
      .execute();
    await complete(TOMATO, 'fertilize', d(12));
    expect(await dueOf(a, 'fertilize')).toEqual([d(12), d(26)]);
    // B: a plant of your own with a repeating rule added after planting.
    const chili = await ownPlant('My Chili');
    const b = await plant(chili.id, TODAY);
    await addRule(chili.id, { task_type: 'prune', timing_type: 'recurring', recurrence_days: 30 });
    // C: a planting taken out.
    const c = await plant(TOMATO, TODAY);
    await takeOut(c);

    await topUpTasks(db, TODAY);

    expect(await dueOf(a, 'fertilize')).toEqual([12, 26, 40, 54, 68, 82].map(d));
    const done = await db
      .selectFrom('tasks')
      .select('completed_at')
      .where('plant_id', '=', TOMATO)
      .where('due_date', '=', d(12))
      .executeTakeFirstOrThrow();
    expect(done.completed_at).not.toBeNull();
    expect(await dueOf(a, 'harvest')).toEqual([]); // planted -100 + 75: past
    expect(await dueOf(b, 'prune')).toEqual([d(30), d(60), d(90)]);
    const openForC = await db
      .selectFrom('task_plantings')
      .innerJoin('tasks', 'tasks.id', 'task_plantings.task_id')
      .select('tasks.id')
      .where('task_plantings.planting_id', '=', c.id)
      .where('tasks.completed_at', 'is', null)
      .execute();
    expect(openForC).toEqual([]);

    const before = await countTasks();
    await topUpTasks(db, TODAY);
    expect(await countTasks()).toBe(before);
  });

  it('runs under a lock and also deletes expired sessions', async () => {
    const { plant } = await setUp();
    await plant(TOMATO, TODAY);
    await db
      .insertInto('sessions')
      .values({
        id: 'expired',
        user_id: (await db.selectFrom('users').select('id').executeTakeFirstOrThrow()).id,
        expires_at: d(-1),
      })
      .execute();
    const result = await runNightly(db, NOW);
    expect(result).toEqual({ plants: 1, expiredSessions: 1 });
    expect(
      await db.selectFrom('sessions').select('id').where('id', '=', 'expired').execute(),
    ).toEqual([]);
  });
});

// --- Old tests 0012 and 0013 ------------------------------------------------------------

describe('yearly rules (old tests 0012 and 0013)', () => {
  it('give month-long tasks for the coming 12 months, from the planting on', async () => {
    const { plant, ownPlant, addRule } = await setUp();
    const catmint = await ownPlant('Catmint');
    await addRule(catmint.id, { task_type: 'cut_back', timing_type: 'yearly', month: 4 });
    await addRule(catmint.id, { task_type: 'mulch', timing_type: 'yearly', month: 5 });

    // Planted today: April (still under way) and April next year; May for the mulch.
    const first = await plant(catmint.id, TODAY);
    expect(await periodsOf(first, 'cut_back')).toEqual([
      '2027-04-01..2027-04-30',
      '2028-04-01..2028-04-30',
    ]);
    expect(await periodsOf(first, 'mulch')).toEqual(['2027-05-01..2027-05-31']);

    // Planted after this April ends: this year's cut-back is skipped, next year's isn't.
    const later = await plant(catmint.id, '2027-05-06');
    expect(await periodsOf(later, 'cut_back')).toEqual(['2028-04-01..2028-04-30']);

    // The top-up brings back a missing yearly task, keeps done ones, adds nothing twice.
    await db
      .deleteFrom('tasks')
      .where('plant_id', '=', catmint.id)
      .where('task_type', '=', 'mulch')
      .execute();
    await complete(catmint.id, 'cut_back', '2027-04-01');
    await topUpTasks(db, TODAY);
    await topUpTasks(db, TODAY);
    expect(await periodsOf(first, 'mulch')).toEqual(['2027-05-01..2027-05-31']);
    expect(await periodsOf(first, 'cut_back')).toHaveLength(2);
  });

  it('for early or late in the month give tasks due for that half only', async () => {
    const { plant, ownPlant, addRule } = await setUp();
    const sage = await ownPlant('Sage');
    await addRule(sage.id, {
      task_type: 'prune',
      timing_type: 'yearly',
      month: 5,
      month_part: 'early',
    });
    await addRule(sage.id, {
      task_type: 'mulch',
      timing_type: 'yearly',
      month: 5,
      month_part: 'late',
    });
    await addRule(sage.id, { task_type: 'divide', timing_type: 'yearly', month: 5 });

    const first = await plant(sage.id, TODAY);
    expect(await periodsOf(first, 'prune')).toEqual(['2027-05-01..2027-05-15']);
    expect(await periodsOf(first, 'mulch')).toEqual(['2027-05-16..2027-05-31']);
    expect(await periodsOf(first, 'divide')).toEqual(['2027-05-01..2027-05-31']);

    // Planted on the 20th: the early half is over, the late half still counts.
    const late = await plant(sage.id, '2027-05-20');
    expect(await periodsOf(late, 'prune')).toEqual([]);
    expect(await periodsOf(late, 'mulch')).toEqual(['2027-05-16..2027-05-31']);

    // The top-up keeps the halves, adding nothing twice.
    await db
      .deleteFrom('tasks')
      .where('plant_id', '=', sage.id)
      .where('task_type', '=', 'mulch')
      .execute();
    await topUpTasks(db, TODAY);
    await topUpTasks(db, TODAY);
    expect(await periodsOf(first, 'mulch')).toEqual(['2027-05-16..2027-05-31']);
  });
});

// --- Old test 0019 ----------------------------------------------------------------------

describe('shared tasks (old test 0019)', () => {
  it('plantings of a plant share tasks that fall together and one repeating schedule', async () => {
    const { plant, takeOut, ownPlant, addRule } = await setUp();
    const lungwort = await ownPlant('Lungwort');
    await addRule(lungwort.id, {
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 10,
    });
    await addRule(lungwort.id, {
      task_type: 'harvest',
      timing_type: 'offset_from_planting',
      offset_days: 30,
    });

    // 1. The first planting gets its tasks.
    const one = await plant(lungwort.id, TODAY);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe(
      '10:1 20:1 30:1 40:1 50:1 60:1 70:1 80:1 90:1',
    );
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('30:1');

    // 2. A second, planted the same day, shares every task.
    const two = await plant(lungwort.id, TODAY);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe(
      '10:2 20:2 30:2 40:2 50:2 60:2 70:2 80:2 90:2',
    );
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('30:2');

    // 3. A third, planted 3 days ago: fertilizing follows the earliest planting, for all;
    //    its harvest falls on its own day.
    const three = await plant(lungwort.id, d(-3));
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe(
      '7:3 17:3 27:3 37:3 47:3 57:3 67:3 77:3 87:3',
    );
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('27:1 30:2');

    // 4. One task per plant, type and day.
    const user = await db.selectFrom('users').select('id').executeTakeFirstOrThrow();
    await expect(
      db
        .insertInto('tasks')
        .values({ user_id: user.id, plant_id: lungwort.id, task_type: 'harvest', due_date: d(30) })
        .execute(),
    ).rejects.toThrow(/tasks_one_per_plant_day/);

    // 5. Taking out the earliest planting: its harvest goes, the schedule moves back, and
    //    a task it completed stays with it as history.
    await complete(lungwort.id, 'fertilize', d(7));
    await takeOut(three);
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('30:2');
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe(
      '10:2 20:2 30:2 40:2 50:2 60:2 70:2 80:2 90:2',
    );
    const history = await db
      .selectFrom('task_plantings')
      .innerJoin('tasks', 'tasks.id', 'task_plantings.task_id')
      .select('tasks.id')
      .where('task_plantings.planting_id', '=', three.id)
      .where('tasks.completed_at', 'is not', null)
      .execute();
    expect(history).toHaveLength(1);

    // 6. A shared task losing a planting stays; losing its last one, it goes.
    await takeOut(two);
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('30:1');
    await takeOut(one);
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('-');
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe('-');

    // 7. The nightly top-up adds what's missing.
    await plant(lungwort.id, TODAY);
    await db
      .deleteFrom('tasks')
      .where('plant_id', '=', lungwort.id)
      .where('task_type', '=', 'fertilize')
      .where('due_date', '=', d(50))
      .execute();
    await topUpTasks(db, TODAY);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe(
      '10:1 20:1 30:1 40:1 50:1 60:1 70:1 80:1 90:1',
    );
  });
});

// --- Old test 0020 ----------------------------------------------------------------------

describe('rule changes update tasks right away (old test 0020)', () => {
  it('adding, changing and deleting a rule; completed tasks stay', async () => {
    const { plant, ownPlant, addRule, user } = await setUp();
    const lungwort = await ownPlant('Lungwort');
    const fertilize = await addRule(lungwort.id, {
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 30,
    });
    await plant(lungwort.id, TODAY);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe('30:1 60:1 90:1');

    await addRule(lungwort.id, {
      task_type: 'harvest',
      timing_type: 'offset_from_planting',
      offset_days: 20,
    });
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('20:1');

    await complete(lungwort.id, 'fertilize', d(30));
    const changed = await call(user, 'PUT', `/api/care-rules/${fertilize.id}`, {
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 45,
    });
    expect(changed.statusCode).toBe(200);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe('45:1 90:1');
    const done = await db
      .selectFrom('tasks')
      .select('id')
      .where('plant_id', '=', lungwort.id)
      .where('completed_at', 'is not', null)
      .execute();
    expect(done).toHaveLength(1);

    expect((await call(user, 'DELETE', `/api/care-rules/${fertilize.id}`)).statusCode).toBe(204);
    expect(await openTasksOf(lungwort.id, 'fertilize')).toBe('-');
    expect(await openTasksOf(lungwort.id, 'harvest')).toBe('20:1');
  });
});

// --- Old tests 0021, 0022 and 0023 ------------------------------------------------------

describe('repeating rules within months (old tests 0021, 0022, 0023)', () => {
  /** The months of the plant's tasks of a type, and whether all fall on days 1, 8, 15, 22, 29. */
  async function harvestMonths(plantId: string) {
    const rows = await db
      .selectFrom('tasks')
      .select('due_date')
      .where('plant_id', '=', plantId)
      .where('task_type', '=', 'harvest')
      .execute();
    const months = [...new Set(rows.map((r) => Number(r.due_date.slice(5, 7))))].sort(
      (a, b) => a - b,
    );
    const weekly = rows.every((r) => [1, 8, 15, 22, 29].includes(Number(r.due_date.slice(8))));
    return { months, weekly };
  }

  it('a rule following the plant’s harvest months moves with them', async () => {
    const { plant, ownPlant, addRule, user } = await setUp();
    const chives = await ownPlant('Chives', { harvest_months: [5] }); // today + 30 is in May
    await addRule(chives.id, {
      task_type: 'harvest',
      timing_type: 'recurring',
      recurrence_days: 7,
      season: 'harvest',
    });
    await plant(chives.id, TODAY);
    expect(await harvestMonths(chives.id)).toEqual({ months: [5], weekly: true });

    await call(user, 'PATCH', `/api/plants/${chives.id}`, { harvest_months: [6] });
    expect(await harvestMonths(chives.id)).toEqual({ months: [6], weekly: true });

    await call(user, 'PATCH', `/api/plants/${chives.id}`, { harvest_months: [] });
    expect(await harvestMonths(chives.id)).toEqual({ months: [], weekly: true });
  });

  it('a season months away is planned a year ahead; all-year repeating tasks still 90 days', async () => {
    const { plant, ownPlant, addRule } = await setUp();
    const chives = await ownPlant('Chives', { harvest_months: [10] }); // about 200 days away
    await addRule(chives.id, {
      task_type: 'harvest',
      timing_type: 'recurring',
      recurrence_days: 7,
      season: 'harvest',
    });
    await addRule(chives.id, {
      task_type: 'fertilize',
      timing_type: 'recurring',
      recurrence_days: 30,
    });
    await plant(chives.id, TODAY);

    expect((await harvestMonths(chives.id)).months).toEqual([10]);
    const fertilize = await db
      .selectFrom('tasks')
      .select('due_date')
      .where('plant_id', '=', chives.id)
      .where('task_type', '=', 'fertilize')
      .execute();
    expect(fertilize.length).toBeGreaterThan(0);
    expect(fertilize.every((t) => t.due_date <= d(90))).toBe(true);
  });

  it('the marigold deadheads only while it flowers (June to October); own plants may deadhead too', async () => {
    const { plant, ownPlant, addRule } = await setUp();
    await plant(MARIGOLD, TODAY);
    const deadhead = await db
      .selectFrom('tasks')
      .select('due_date')
      .where('plant_id', '=', MARIGOLD)
      .where('task_type', '=', 'deadhead')
      .execute();
    expect(deadhead.length).toBeGreaterThan(0);
    expect(
      deadhead.every(
        (t) => Number(t.due_date.slice(5, 7)) >= 6 && Number(t.due_date.slice(5, 7)) <= 10,
      ),
    ).toBe(true);

    const rose = await ownPlant('Rose');
    await addRule(rose.id, {
      task_type: 'deadhead',
      timing_type: 'recurring',
      recurrence_days: 10,
    });
  });
});

// --- The tasks API ----------------------------------------------------------------------

describe('GET/POST/PATCH /api/tasks', () => {
  it('lists tasks by due date with their plant and places', async () => {
    const { user, plant, bed } = await setUp();
    await plant(TOMATO, TODAY);
    await plant(TOMATO, TODAY);
    const tasks = (await call(user, 'GET', '/api/tasks')).json() as Task[];
    expect(tasks.map((t) => t.due_date)).toEqual([...tasks.map((t) => t.due_date)].sort());
    expect(tasks[0]).toEqual({
      id: expect.any(String),
      plant_id: TOMATO,
      task_type: 'seed_start',
      due_date: TODAY,
      due_until: null,
      completed_at: null,
      plant: { name: 'Tomato', name_cs: 'Rajče' },
      places: [
        { cell_row: 0, cell_col: 0, bed: { id: bed.id, name: 'Bed' }, cultivar: null },
        { cell_row: 0, cell_col: 1, bed: { id: bed.id, name: 'Bed' }, cultivar: null },
      ],
    });
  });

  it('filters to open tasks due by a day', async () => {
    const { user, plant } = await setUp();
    await plant(TOMATO, TODAY);
    await complete(TOMATO, 'seed_start', TODAY);
    const open = (
      await call(user, 'GET', `/api/tasks?status=open&until=${d(21)}`)
    ).json() as Task[];
    expect(open.map((t) => `${t.task_type} ${t.due_date}`)).toEqual([
      `fertilize ${d(14)}`,
      `transplant ${d(21)}`,
    ]);
  });

  it('completes and un-completes a task', async () => {
    const { user, plant } = await setUp();
    await plant(TOMATO, TODAY);
    const [first] = (await call(user, 'GET', '/api/tasks')).json() as Task[];

    const done = await call(user, 'PATCH', `/api/tasks/${first!.id}`, { completed: true });
    expect(done.json()).toMatchObject({ id: first!.id, completed_at: NOW.toISOString() });
    const undone = await call(user, 'PATCH', `/api/tasks/${first!.id}`, { completed: false });
    expect(undone.json()).toMatchObject({ id: first!.id, completed_at: null });
  });

  it('adds a manual task, with no plant and no places', async () => {
    const { user } = await setUp();
    const res = await call(user, 'POST', '/api/tasks', { task_type: 'mulch', due_date: d(3) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      plant_id: null,
      plant: null,
      places: [],
      due_date: d(3),
      task_type: 'mulch',
    });
  });

  it('shows and changes only your own tasks', async () => {
    const { user, plant } = await setUp();
    await plant(TOMATO, TODAY);
    const other = await signedInUser(db, 'other@example.com', NOW);
    const [mine] = (await call(user, 'GET', '/api/tasks')).json() as Task[];

    expect((await call(other, 'GET', '/api/tasks')).json()).toEqual([]);
    expect(
      (await call(other, 'PATCH', `/api/tasks/${mine!.id}`, { completed: true })).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/tasks' })).statusCode).toBe(401);
  });
});
