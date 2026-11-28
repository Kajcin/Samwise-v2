// When a care rule's tasks are due. Pure functions, ported from the old SQL functions
// care_rule_due_dates, seasonal_repeat_dates, yearly_rule_months and care_rule_periods
// (migrations 0004, 0012, 0013, 0021, 0022).
import {
  addDays,
  addMonthsToMonthStart,
  daysBetween,
  lastDayOfMonth,
  makeDate,
  maxDate,
  yearOf,
} from '../dates.js';

/** One-off tasks, and tasks repeating all year, are planned this many days ahead. */
export const TASK_WINDOW_DAYS = 90;
/** Yearly tasks, and tasks repeating within months, are planned this many days ahead. */
export const YEARLY_WINDOW_DAYS = 365;

export interface RuleTiming {
  timing_type: 'offset_from_planting' | 'recurring' | 'yearly';
  offset_days: number | null;
  recurrence_days: number | null;
  month: number | null;
  month_part: 'early' | 'late' | null;
  months: number[];
  season: 'harvest' | 'flowering' | null;
}

export interface PlantSeasons {
  harvest_months: number[];
  flowering_months: number[];
}

export interface Period {
  due_date: string;
  /** The last day of a task due during a period (a yearly rule's month); null for one day. */
  due_until: string | null;
}

/** The months a repeating rule keeps to: its own, or the plant's season (empty: all year). */
export function ruleMonths(rule: RuleTiming, plant: PlantSeasons): number[] {
  if (rule.season === 'harvest') return plant.harvest_months;
  if (rule.season === 'flowering') return plant.flowering_months;
  return rule.months;
}

/**
 * Due dates of a one-off rule (planted + offset, if not before `from`) or of a repeating
 * rule (planted + k × every for k ≥ 1, within from..to).
 */
export function dueDates(rule: RuleTiming, planted: string, from: string, to: string): string[] {
  if (rule.timing_type === 'offset_from_planting') {
    const due = addDays(planted, rule.offset_days!);
    return due >= from ? [due] : [];
  }
  if (rule.timing_type !== 'recurring') return [];
  const every = rule.recurrence_days!;
  const first = Math.max(1, Math.ceil(daysBetween(planted, from) / every));
  const last = Math.floor(daysBetween(planted, to) / every);
  const dates: string[] = [];
  for (let k = first; k <= last; k++) dates.push(addDays(planted, k * every));
  return dates;
}

/**
 * Every `every` days within `months`, starting afresh on the 1st of each season (a run of
 * consecutive months, also over the new year; all twelve months are one season from
 * January), within from..to.
 */
export function seasonalRepeatDates(
  months: number[],
  every: number,
  from: string,
  to: string,
): string[] {
  const set = new Set(months);
  if (set.size === 0) return [];
  const prev = (m: number) => ((m + 10) % 12) + 1;
  const next = (m: number, k: number) => ((m + k - 1) % 12) + 1;

  const dates = new Set<string>();
  for (const start of set) {
    if (set.size === 12 ? start !== 1 : set.has(prev(start))) continue;
    let runLength = 1;
    while (runLength < 12 && set.has(next(start, runLength))) runLength++;

    for (let y = yearOf(from) - 1; y <= yearOf(to); y++) {
      const seasonStart = makeDate(y, start, 1);
      const seasonEnd = addDays(addMonthsToMonthStart(seasonStart, runLength), -1);
      for (let d = seasonStart; d <= seasonEnd; d = addDays(d, every)) {
        if (d >= from && d <= to) dates.add(d);
      }
    }
  }
  return [...dates].sort();
}

/** The first days of a yearly rule's months that aren't over by `max(from, planted)`. */
export function yearlyRuleMonths(
  rule: RuleTiming,
  planted: string,
  from: string,
  to: string,
): string[] {
  if (rule.timing_type !== 'yearly') return [];
  const starts: string[] = [];
  const notBefore = maxDate(from, planted);
  for (let y = yearOf(from); y <= yearOf(to); y++) {
    const start = makeDate(y, rule.month!, 1);
    if (start <= to && lastDayOfMonth(start) >= notBefore) starts.push(start);
  }
  return starts;
}

/**
 * The tasks a rule gives a planting, from `today` on. `planted` is the planting's date, or
 * for repeating rules the plant's earliest active planting (so its plantings share one
 * schedule).
 */
export function rulePeriods(
  rule: RuleTiming,
  plant: PlantSeasons,
  planted: string,
  today: string,
): Period[] {
  const taskWindowEnd = addDays(today, TASK_WINDOW_DAYS);
  const yearlyWindowEnd = addDays(today, YEARLY_WINDOW_DAYS);
  const notBefore = maxDate(today, planted);

  switch (rule.timing_type) {
    case 'offset_from_planting':
      return oneDay(dueDates(rule, planted, today, taskWindowEnd));
    case 'recurring': {
      const months = ruleMonths(rule, plant);
      const allYear = rule.season === null && rule.months.length === 0;
      if (allYear) return oneDay(dueDates(rule, planted, today, taskWindowEnd));
      return oneDay(seasonalRepeatDates(months, rule.recurrence_days!, notBefore, yearlyWindowEnd));
    }
    case 'yearly':
      return yearlyRuleMonths(rule, planted, today, yearlyWindowEnd)
        .map((start) => ({
          due_date: rule.month_part === 'late' ? addDays(start, 15) : start,
          due_until: rule.month_part === 'early' ? addDays(start, 14) : lastDayOfMonth(start),
        }))
        .filter((p) => p.due_until >= notBefore);
  }
}

function oneDay(dates: string[]): Period[] {
  return dates.map((due_date) => ({ due_date, due_until: null }));
}
