import { z } from 'zod';

/** A bed's box can't grow beyond this many rows or columns. */
export const MAX_BED_SIZE = 20;

/** A position in a bed's box, 0-based: [row, col]. */
export const position = z.tuple([z.number().int(), z.number().int()]);

export const bed = z.object({
  id: z.guid(),
  name: z.string(),
  /** rows × cols is the bed's box; `gaps` are the positions in it that aren't part of the bed. */
  rows: z.number().int(),
  cols: z.number().int(),
  gaps: z.array(position),
});
export type Bed = z.infer<typeof bed>;

export const planting = z.object({
  id: z.guid(),
  bed_id: z.guid(),
  cell_row: z.number().int(),
  cell_col: z.number().int(),
  plant_id: z.guid(),
  /** YYYY-MM-DD */
  planted_date: z.iso.date(),
  status: z.enum(['active', 'removed']),
});
export type Planting = z.infer<typeof planting>;

const bedName = z.string().trim().min(1).max(100);
const bedSize = z.number().int().min(1).max(MAX_BED_SIZE);

export const createBedBody = z.object({ name: bedName, rows: bedSize, cols: bedSize });
export type CreateBed = z.infer<typeof createBedBody>;

export const renameBedBody = z.object({ name: bedName });

/** Adding a slot: a gap inside the box, or a position just outside it (row or col -1 allowed). */
export const addSlotBody = z.object({
  row: z.number().int().min(-1).max(MAX_BED_SIZE),
  col: z.number().int().min(-1).max(MAX_BED_SIZE),
});

export const createPlantingBody = z.object({
  row: z.number().int().min(0),
  col: z.number().int().min(0),
  plant_id: z.guid(),
  planted_date: z.iso.date(),
});
export type CreatePlanting = z.infer<typeof createPlantingBody>;

/**
 * Why a garden change was refused (the `error` of a 409 or 400 response).
 * - slot_exists, slot_not_adjacent, bed_too_large: adding a slot
 * - slot_not_found, slot_last: removing a slot
 * - bed_not_empty: deleting a bed that still has plants
 * - cell_occupied, not_a_slot, plant_not_found: planting
 */
export const gardenErrors = [
  'slot_exists',
  'slot_not_adjacent',
  'bed_too_large',
  'slot_not_found',
  'slot_last',
  'bed_not_empty',
  'cell_occupied',
  'not_a_slot',
  'plant_not_found',
] as const;
export type GardenError = (typeof gardenErrors)[number];
