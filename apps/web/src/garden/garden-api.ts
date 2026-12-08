import type { Bed, CreatePlanting, Planting } from '@samwise/shared';
import { api } from '../core/api';

/** Beds and plantings (the API's /api/beds and /api/plantings). Refusals are ApiError codes (gardenErrors). */
export const gardenApi = {
  listBeds: () => api.get<Bed[]>('/api/beds'),
  createBed: (name: string, rows: number, cols: number) =>
    api.post<Bed>('/api/beds', { name, rows, cols }),
  renameBed: (bedId: string, name: string) => api.patch<Bed>(`/api/beds/${bedId}`, { name }),
  /** Only an empty bed (else bed_not_empty), with its history. */
  deleteBed: (bedId: string) => api.delete(`/api/beds/${bedId}`),
  /**
   * Adds a slot: a gap of the bed, or a spot next to its edge (the bed grows; at the top or
   * the left its plants move along). Returns the bed as it is now.
   */
  addSlot: (bedId: string, row: number, col: number) =>
    api.post<Bed>(`/api/beds/${bedId}/slots`, { row, col }),
  /** Removes a slot, taking out the plant in it (kept as history); the bed shrinks to fit. */
  removeSlot: (bedId: string, row: number, col: number) =>
    api.delete<Bed>(`/api/beds/${bedId}/slots/${row}/${col}`),
  listActivePlantings: (bedId: string) => api.get<Planting[]>(`/api/beds/${bedId}/plantings`),
  /** Plants in a slot (cell_occupied if one grows there already). */
  plant: (bedId: string, planting: CreatePlanting) =>
    api.post<Planting>(`/api/beds/${bedId}/plantings`, planting),
  /** Sets or clears which of the plant's cultivars grows there. */
  setCultivar: (plantingId: string, cultivarId: string | null) =>
    api.patch<Planting>(`/api/plantings/${plantingId}`, { cultivar_id: cultivarId }),
  /** Takes the plant out (kept for history); frees the cell. */
  removePlanting: (plantingId: string) => api.delete(`/api/plantings/${plantingId}`),
};

/** Whether (row, col) is a gap of the bed rather than a slot. */
export function isGap(bed: Pick<Bed, 'gaps'>, row: number, col: number): boolean {
  return bed.gaps.some(([r, c]) => r === row && c === col);
}

/** How many slots (cells a plant can go in) the bed has. */
export function slotCount(bed: Pick<Bed, 'rows' | 'cols' | 'gaps'>): number {
  return bed.rows * bed.cols - bed.gaps.length;
}

export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}
