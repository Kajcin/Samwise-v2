// The calendar worker: works through the calendar outbox every few seconds, in the API
// process (replacing the old pg_net webhooks to an Edge Function).
import type { CalendarGoogle } from '../calendar/google.js';
import { BATCH_SIZE, syncCalendarOutbox } from '../calendar/sync.js';
import type { Db } from '../db/index.js';

type Log = {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
};

/**
 * Runs a sync round now and then every `intervalMs`, or straight away again after a full
 * round. A change therefore reaches Google Calendar within seconds, and changes made
 * while Google was unreachable go out once it answers again. Returns a function that stops
 * it, resolving once a running round has finished.
 */
export function startCalendarWorker(
  db: Db,
  google: CalendarGoogle,
  log: Log,
  intervalMs = 5000,
): () => Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let current: Promise<void> = Promise.resolve();

  const round = async () => {
    let full = false;
    try {
      const summary = await syncCalendarOutbox(db, google, new Date(), log);
      full = summary.claimed === BATCH_SIZE;
      if (summary.claimed > 0) log.info(summary, 'calendar sync round');
    } catch (err) {
      log.error({ err }, 'calendar sync round failed'); // e.g. the database is unreachable
    }
    if (!stopped) timer = setTimeout(run, full ? 0 : intervalMs);
  };
  const run = () => {
    current = round();
  };
  run();

  // Lets a running round finish (so shutdown doesn't close the database under it).
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}
