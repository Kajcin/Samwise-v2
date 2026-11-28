import type { Transaction } from 'kysely';
import type { Database } from '../db/schema.js';

export interface SyncOptions {
  /** Today, YYYY-MM-DD (see utcToday). */
  today: string;
  /** Also detach plantings from upcoming tasks they no longer have (the old p_prune). */
  prune: boolean;
}

/**
 * Brings a plant's generated tasks in line with its active plantings and care rules (the
 * old sync_plant_tasks). Called whenever a planting is added or taken out, and when care
 * rules or the plant's seasons change.
 *
 * Phase 3 builds this in steps: the garden calls it already; the task generation step
 * fills it in. Until then it does nothing.
 */
export async function syncPlantTasks(
  _trx: Transaction<Database>,
  _userId: string,
  _plantId: string,
  _options: SyncOptions,
): Promise<void> {}
