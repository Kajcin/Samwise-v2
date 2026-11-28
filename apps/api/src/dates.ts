// Calendar dates as 'YYYY-MM-DD' strings, computed in UTC so no time zone or daylight
// saving shift can move a day.

/**
 * Today as YYYY-MM-DD, in UTC, the same as the old database's current_date (Supabase runs
 * in UTC). Task due dates and windows are counted from it.
 */
export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toTime(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function fromTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromTime(toTime(date) + days * DAY_MS);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toTime(to) - toTime(from)) / DAY_MS);
}

/** The date for year, month (1-12) and day; months past 12 roll into the next years. */
export function makeDate(year: number, month: number, day = 1): string {
  return fromTime(Date.UTC(year, month - 1, day));
}

/** The first day of the month `months` after the month of `date` (its own month for 0). */
export function addMonthsToMonthStart(date: string, months: number): string {
  return makeDate(yearOf(date), monthOf(date) + months, 1);
}

export function lastDayOfMonth(date: string): string {
  return addDays(addMonthsToMonthStart(date, 1), -1);
}

export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

export function monthOf(date: string): number {
  return Number(date.slice(5, 7));
}

export function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}
