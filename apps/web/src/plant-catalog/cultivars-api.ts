import type { Cultivar, CultivarChanges, CultivarDeletionCheck, PlantPhoto } from '@samwise/shared';
import { api } from '../core/api';

export type { Cultivar };

/** What the cultivar dialog sends: empty notes and link become null. */
export interface CultivarInput {
  name: string;
  notes: string | null;
  source_url: string | null;
}

/**
 * Your cultivars of a plant ("Hidcote" lavender): yours also on built-in plants. They share
 * the plant's care; they have their own notes, link and photos.
 */
export const cultivarsApi = {
  /** All of yours, of every plant (catalog, garden). */
  listAll: () => api.get<Cultivar[]>('/api/cultivars'),
  /** Yours of one plant, by name. */
  list: (plantId: string) => api.get<Cultivar[]>(`/api/plants/${plantId}/cultivars`),
  create: (plantId: string, fields: CultivarInput) =>
    api.post<Cultivar>(`/api/plants/${plantId}/cultivars`, fields),
  update: (cultivarId: string, changes: CultivarChanges) =>
    api.patch<Cultivar>(`/api/cultivars/${cultivarId}`, changes),
  /** The beds it's in now (it can't be deleted while it's in any). */
  deletionCheck: (cultivarId: string) =>
    api.get<CultivarDeletionCheck>(`/api/cultivars/${cultivarId}/deletion-check`),
  remove: (cultivarId: string) => api.delete(`/api/cultivars/${cultivarId}`),

  /** The main photo of each of your cultivars that has photos, by cultivar id. */
  async mainPhotos(): Promise<Map<string, PlantPhoto>> {
    const photos = await api.get<PlantPhoto[]>('/api/photos/main/cultivars');
    return new Map(photos.map((p) => [p.cultivar_id!, p]));
  },
};

/** Cultivars by plant id, each plant's by name (for the catalog and the garden). */
export function byPlant(cultivars: readonly Cultivar[]): Map<string, Cultivar[]> {
  const map = new Map<string, Cultivar[]>();
  for (const c of cultivars) map.set(c.plant_id, [...(map.get(c.plant_id) ?? []), c]);
  for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return map;
}
