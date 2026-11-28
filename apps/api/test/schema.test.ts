import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './db.js';

const db = createTestDb();
afterAll(() => db.destroy());

/** Runs `fn` in a transaction that is always rolled back, so tests leave no rows behind. */
async function inRollback(fn: (trx: typeof db) => Promise<void>) {
  const rollback = new Error('rollback');
  await expect(
    db.transaction().execute(async (trx) => {
      await fn(trx);
      throw rollback;
    }),
  ).rejects.toBe(rollback);
}

// Port of ../Samwise/supabase/tests/sql/0002_seed_catalog.test.sql. Its other half (users
// can't change built-in plants) moves to the plant catalog service tests in phase 3.
describe('built-in plant catalog', () => {
  it('has the 8 built-in plants with their fixed ids', async () => {
    const plants = await db
      .selectFrom('plants_catalog')
      .select(['id', 'name', 'name_cs'])
      .where('user_id', 'is', null)
      .orderBy('id')
      .execute();
    expect(plants).toHaveLength(8);
    expect(plants[0]).toEqual({
      id: 'a0000000-0000-0000-0000-000000000001',
      name: 'Tomato',
      name_cs: 'Rajče',
    });
    expect(plants.map((p) => p.name)).toEqual([
      'Tomato',
      'Basil',
      'Lettuce',
      'Carrot',
      'Pepper',
      'Marigold',
      'Zucchini',
      'Spinach',
    ]);
  });

  it('has the 22 built-in care rules', async () => {
    const { count } = await db
      .selectFrom('care_rules')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    expect(Number(count)).toBe(22);
  });

  it('reads months and uses as arrays', async () => {
    const tomato = await db
      .selectFrom('plants_catalog')
      .select(['uses', 'flowering_months', 'harvest_months'])
      .where('id', '=', 'a0000000-0000-0000-0000-000000000001')
      .executeTakeFirstOrThrow();
    expect(tomato).toEqual({
      uses: ['vegetable'],
      flowering_months: [6, 7, 8],
      harvest_months: [7, 8, 9, 10],
    });
  });

  // Old test 0009 step 1.
  it('gives every built-in plant Czech texts, and rule notes in both languages or neither', async () => {
    const missing = await db
      .selectFrom('plants_catalog')
      .select('id')
      .where('user_id', 'is', null)
      .where((eb) => eb.or([eb('name_cs', 'is', null), eb('notes_cs', 'is', null)]))
      .execute();
    expect(missing).toEqual([]);
    const rules = await db.selectFrom('care_rules').select(['notes', 'notes_cs']).execute();
    expect(rules.every((r) => (r.notes === null) === (r.notes_cs === null))).toBe(true);
  });

  // Old tests 0015 step 4 and 0016 step 4.
  it('gives every built-in plant its traits and a season', async () => {
    const plants = await db
      .selectFrom('plants_catalog')
      .select(['id', 'life_cycle', 'growth_form', 'uses', 'flowering_months', 'harvest_months'])
      .where('user_id', 'is', null)
      .execute();
    for (const p of plants) {
      expect(p).toMatchObject({ life_cycle: 'annual', growth_form: 'herbaceous' });
      expect(p.uses.length).toBeGreaterThan(0);
      expect(p.flowering_months.length + p.harvest_months.length).toBeGreaterThan(0);
    }
    const byId = (n: number) => plants.find((p) => p.id.endsWith(`00${n}`))!;
    expect(byId(2).uses).toEqual(['herb']); // basil
    expect(byId(6)).toMatchObject({ uses: ['ornamental'], harvest_months: [] }); // marigold
    expect(byId(8).harvest_months).toEqual([4, 5, 6, 9, 10]); // spinach: spring and autumn
  });

  it('keeps the marigold deadheading every 7 days while it flowers', async () => {
    const rule = await db
      .selectFrom('care_rules')
      .select(['timing_type', 'recurrence_days', 'season'])
      .where('plant_id', '=', 'a0000000-0000-0000-0000-000000000006')
      .where('task_type', '=', 'deadhead')
      .executeTakeFirstOrThrow();
    expect(rule).toEqual({ timing_type: 'recurring', recurrence_days: 7, season: 'flowering' });
  });
});

describe('users', () => {
  it('treats emails that differ only in case as the same account', async () => {
    await inRollback(async (trx) => {
      await trx.insertInto('users').values({ email: 'Gardener@Example.com' }).execute();
      await expect(
        trx.insertInto('users').values({ email: 'gardener@example.com' }).execute(),
      ).rejects.toThrow(/users_email_unique/);
    });
  });
});

describe('schema', () => {
  it('returns dates as YYYY-MM-DD strings', async () => {
    const { rows } = await sql<{ d: string }>`select date '2027-03-01' as d`.execute(db);
    expect(rows[0]?.d).toBe('2027-03-01');
  });

  it('stores bed gaps written as JSON text and reads them back as arrays', async () => {
    await inRollback(async (trx) => {
      const user = await trx
        .insertInto('users')
        .values({ email: 'beds@example.com' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const bed = await trx
        .insertInto('beds')
        .values({
          user_id: user.id,
          name: 'L-shaped',
          rows: 2,
          cols: 2,
          gaps: JSON.stringify([[0, 1]]),
        })
        .returning('gaps')
        .executeTakeFirstOrThrow();
      expect(bed.gaps).toEqual([[0, 1]]);
    });
  });
});
