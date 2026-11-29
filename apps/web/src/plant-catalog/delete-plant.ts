import type { useConfirm } from '../core/confirm/confirm';
import { msg, t, type Message } from '../i18n';
import { catalogApi } from './catalog-api';

/** What came of asking to delete a plant. */
export type PlantDeletionDecision =
  { kind: 'confirmed' } | { kind: 'cancelled' } | { kind: 'blocked'; message: Message };

/** "This plant is in the bed Herbs right now. Remove it from the garden first…" */
export function inGardenMessage(beds: readonly string[]): Message {
  return msg('plant.errors.inGarden', { count: beds.length, beds: beds.join(', ') });
}

/**
 * The same steps wherever a plant can be deleted (the catalog's ✕, the plant page's trash):
 * a plant in a bed right now can't be deleted (the message says where); otherwise the usual
 * question, mentioning the completed tasks of past plantings that go with it. Rejects if the
 * check fails.
 */
export async function decidePlantDeletion(
  confirm: ReturnType<typeof useConfirm>,
  plantId: string,
  name: string,
): Promise<PlantDeletionDecision> {
  const check = await catalogApi.deletionCheck(plantId);
  if (check.active_beds.length) {
    return { kind: 'blocked', message: inGardenMessage(check.active_beds) };
  }
  const history = check.completed_tasks
    ? ' ' + t('plant.deleteHistory', { count: check.completed_tasks })
    : '';
  const confirmed = await confirm.ask({
    title: t('plant.deleteTitle'),
    message: t('plant.deleteMessage', { name }) + history,
    confirmLabel: t('plant.deleteConfirm'),
    cancelLabel: t('common.cancel'),
    danger: true,
    confirmIcon: 'trash',
  });
  return { kind: confirmed ? 'confirmed' : 'cancelled' };
}
