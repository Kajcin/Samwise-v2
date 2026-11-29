import type {
  CareRule,
  CareRuleFields,
  Plant,
  PlantChanges,
  PlantDeletionCheck,
  PlantFields,
} from '@samwise/shared';
import { api } from '../core/api';
import type { Lang } from '../i18n';

/**
 * The plant catalog: built-in plants (read-only) and your own, with their care rules.
 * Refusals are ApiError codes: read_only, plant_in_garden (with `beds`).
 */
export const catalogApi = {
  /** Built-in plants and yours, by name. */
  list: () => api.get<Plant[]>('/api/plants'),
  get: (plantId: string) => api.get<Plant>(`/api/plants/${plantId}`),
  create: (fields: Partial<PlantFields> & { name: string }) =>
    api.post<Plant>('/api/plants', fields),
  /**
   * Copies a plant (usually a built-in one) and its care rules into your catalog, so they
   * can be edited. The copy gets the name and notes in `lang` as its own texts.
   */
  copy: (plantId: string, lang: Lang) => api.post<Plant>(`/api/plants/${plantId}/copy`, { lang }),
  update: (plantId: string, changes: PlantChanges) =>
    api.patch<Plant>(`/api/plants/${plantId}`, changes),
  deletionCheck: (plantId: string) =>
    api.get<PlantDeletionCheck>(`/api/plants/${plantId}/deletion-check`),
  /** With its care rules, photos, past plantings and their tasks; refused while it's in a bed. */
  delete: (plantId: string) => api.delete(`/api/plants/${plantId}`),
  listCareRules: (plantId: string) => api.get<CareRule[]>(`/api/plants/${plantId}/care-rules`),
  /** The plant's upcoming tasks follow every rule change; done tasks stay. */
  addCareRule: (plantId: string, rule: CareRuleInput) =>
    api.post<CareRule>(`/api/plants/${plantId}/care-rules`, rule),
  replaceCareRule: (ruleId: string, rule: CareRuleInput) =>
    api.put<CareRule>(`/api/care-rules/${ruleId}`, rule),
  deleteCareRule: (ruleId: string) => api.delete(`/api/care-rules/${ruleId}`),
};

/** A care rule as sent (the API nulls the fields of other timings). */
export type CareRuleInput = Partial<CareRuleFields> &
  Pick<CareRuleFields, 'task_type' | 'timing_type'>;
