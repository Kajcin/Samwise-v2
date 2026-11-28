// The pure date functions. Includes the exact cases of the old test 0021 step 1.
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonthsToMonthStart,
  daysBetween,
  lastDayOfMonth,
  makeDate,
} from '../src/dates.js';
import {
  dueDates,
  rulePeriods,
  seasonalRepeatDates,
  yearlyRuleMonths,
  type RuleTiming,
} from '../src/tasks/periods.js';

const rule = (r: Partial<RuleTiming>): RuleTiming => ({
  timing_type: 'recurring',
  offset_days: null,
  recurrence_days: null,
  month: null,
  month_part: null,
  months: [],
  season: null,
  ...r,
});
const noSeasons = { harvest_months: [], flowering_months: [] };
const mmdd = (dates: string[]) => dates.map((d) => d.slice(5)).join(' ');

describe('date helpers', () => {
  it('add days, count days and find month ends across leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(daysBetween('2027-04-10', '2027-03-11')).toBe(-30);
    expect(lastDayOfMonth('2028-02-10')).toBe('2028-02-29');
    expect(lastDayOfMonth('2027-02-10')).toBe('2027-02-28');
    expect(addMonthsToMonthStart('2027-11-20', 3)).toBe('2028-02-01');
    expect(makeDate(2027, 13, 1)).toBe('2028-01-01');
  });
});

describe('seasonalRepeatDates (old test 0021, step 1)', () => {
  it('every 7 days in July and August, from 1 July', () => {
    expect(mmdd(seasonalRepeatDates([7, 8], 7, '2027-01-01', '2027-12-31'))).toBe(
      '07-01 07-08 07-15 07-22 07-29 08-05 08-12 08-19 08-26',
    );
  });

  it('two seasons, each from its 1st', () => {
    expect(mmdd(seasonalRepeatDates([4, 5, 9], 10, '2027-01-01', '2027-12-31'))).toBe(
      '04-01 04-11 04-21 05-01 05-11 05-21 05-31 09-01 09-11 09-21',
    );
  });

  it('a season over the new year runs from 1 November', () => {
    const dates = seasonalRepeatDates([1, 2, 11, 12], 7, '2026-12-01', '2027-02-28');
    expect([dates.length, dates[0], dates.at(-1)]).toEqual([13, '2026-12-06', '2027-02-28']);
  });

  it('all twelve months are one season from January', () => {
    expect(
      mmdd(
        seasonalRepeatDates(
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          100,
          '2027-01-01',
          '2027-12-31',
        ),
      ),
    ).toBe('01-01 04-11 07-20 10-28');
  });

  it('no months, no dates', () => {
    expect(seasonalRepeatDates([], 7, '2027-01-01', '2027-12-31')).toEqual([]);
  });
});

describe('dueDates', () => {
  it('one-off: planted + offset, unless already past', () => {
    const harvest = rule({ timing_type: 'offset_from_planting', offset_days: 75 });
    expect(dueDates(harvest, '2027-04-10', '2027-04-10', '2027-07-09')).toEqual(['2027-06-24']);
    // Not limited by the window...
    expect(dueDates(harvest, '2027-05-10', '2027-04-10', '2027-07-09')).toEqual(['2027-07-24']);
    // ...but nothing in the past.
    expect(dueDates(harvest, '2027-01-01', '2027-04-10', '2027-07-09')).toEqual([]);
  });

  it('repeating: anchored to the planting date, within the window, never on the planting day', () => {
    const fertilize = rule({ recurrence_days: 14 });
    expect(dueDates(fertilize, '2027-04-10', '2027-04-10', '2027-05-10')).toEqual([
      '2027-04-24',
      '2027-05-08',
    ]);
    // Planted 30 days ago: day 42 of the plant is today + 12.
    expect(dueDates(fertilize, '2027-03-11', '2027-04-10', '2027-04-30')).toEqual(['2027-04-22']);
  });
});

describe('yearly rules', () => {
  const cutBack = rule({ timing_type: 'yearly', month: 4 });

  it('this month while under way, and the same month next year if within a year', () => {
    expect(yearlyRuleMonths(cutBack, '2027-04-10', '2027-04-10', '2028-04-09')).toEqual([
      '2027-04-01',
      '2028-04-01',
    ]);
    // From the 1st of the month, a year ahead ends the day before the month starts again.
    expect(yearlyRuleMonths(cutBack, '2027-04-01', '2027-04-01', '2028-03-31')).toEqual([
      '2027-04-01',
    ]);
  });

  it('early is the 1st-15th, late the 16th-last day, none the whole month', () => {
    const periods = (part: 'early' | 'late' | null) =>
      rulePeriods(
        rule({ timing_type: 'yearly', month: 5, month_part: part }),
        noSeasons,
        '2027-04-10',
        '2027-04-10',
      );
    expect(periods('early')).toEqual([{ due_date: '2027-05-01', due_until: '2027-05-15' }]);
    expect(periods('late')).toEqual([{ due_date: '2027-05-16', due_until: '2027-05-31' }]);
    expect(periods(null)).toEqual([{ due_date: '2027-05-01', due_until: '2027-05-31' }]);
  });

  it('planted on the 20th: the early half is over, the late half still counts', () => {
    const early = rule({ timing_type: 'yearly', month: 5, month_part: 'early' });
    const late = rule({ timing_type: 'yearly', month: 5, month_part: 'late' });
    expect(rulePeriods(early, noSeasons, '2027-05-20', '2027-04-10')).toEqual([]);
    expect(rulePeriods(late, noSeasons, '2027-05-20', '2027-04-10')).toEqual([
      { due_date: '2027-05-16', due_until: '2027-05-31' },
    ]);
  });
});

describe('rulePeriods for repeating rules', () => {
  it('all year: 90 days ahead; within months or a season: a year ahead (old test 0022)', () => {
    const allYear = rulePeriods(
      rule({ recurrence_days: 30 }),
      noSeasons,
      '2027-04-10',
      '2027-04-10',
    );
    expect(allYear.map((p) => p.due_date)).toEqual(['2027-05-10', '2027-06-09', '2027-07-09']);

    const harvest = rulePeriods(
      rule({ recurrence_days: 7, season: 'harvest' }),
      { harvest_months: [10], flowering_months: [] },
      '2027-04-10',
      '2027-04-10',
    );
    expect(harvest.map((p) => p.due_date)).toEqual([
      '2027-10-01',
      '2027-10-08',
      '2027-10-15',
      '2027-10-22',
      '2027-10-29',
    ]);
  });

  it('within months: not before the planting', () => {
    const july = rule({ recurrence_days: 7, months: [7] });
    expect(rulePeriods(july, noSeasons, '2027-07-10', '2027-04-10').map((p) => p.due_date)).toEqual(
      ['2027-07-15', '2027-07-22', '2027-07-29'],
    );
  });
});
