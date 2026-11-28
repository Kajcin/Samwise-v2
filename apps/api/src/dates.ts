/**
 * Today as YYYY-MM-DD, in UTC, the same as the old database's current_date (Supabase runs
 * in UTC). Task due dates and windows are counted from it.
 */
export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}
