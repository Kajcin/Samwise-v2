// The garden page's grids, as pure functions. Ported from the Angular app's
// garden-layout.component.ts.
import { MAX_BED_SIZE, type Bed, type Planting } from '@samwise/shared';
import { ApiError } from '../core/api';
import { messageOf } from '../core/errors';
import { msg, type Message } from '../i18n';
import { cellKey, isGap } from './garden-api';

/** A position of the bed's box that isn't part of the bed. */
export const GAP = 'gap';
/** Each position of a bed's box: its planting, null for an empty slot, or GAP. */
export type GridCell = Planting | null | typeof GAP;
export type Grid = GridCell[][];

/** A position in the bed's edit grid: a slot (removable), a "+" (adds a slot), or nothing. */
export interface EditCell {
  row: number;
  col: number;
  kind: 'slot' | 'add' | 'none';
  planting: Planting | null;
}

export function buildGrid(
  rows: number,
  cols: number,
  plantings: Planting[],
  gaps: [number, number][] = [],
): Grid {
  const byCell = new Map(plantings.map((p) => [cellKey(p.cell_row, p.cell_col), p]));
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) =>
      isGap({ gaps }, r, c) ? GAP : (byCell.get(cellKey(r, c)) ?? null),
    ),
  );
}

/**
 * The bed's box with a ring around it, for editing: its slots, a "+" in each gap and in
 * each spot next to a slot just outside the box (not past the size limit), else nothing.
 * Mirrors the API's addSlot (apps/api/src/garden/shape.ts).
 */
export function buildEditGrid(
  bed: Pick<Bed, 'rows' | 'cols'>,
  grid: Grid,
  maxSize: number,
): EditCell[][] {
  const slot = (r: number, c: number) =>
    r >= 0 && r < bed.rows && c >= 0 && c < bed.cols && grid[r]?.[c] !== GAP;
  const rows: EditCell[][] = [];
  for (let r = -1; r <= bed.rows; r++) {
    const row: EditCell[] = [];
    for (let c = -1; c <= bed.cols; c++) {
      if (slot(r, c)) {
        row.push({ row: r, col: c, kind: 'slot', planting: grid[r]![c] as Planting | null });
        continue;
      }
      const inside = r >= 0 && r < bed.rows && c >= 0 && c < bed.cols;
      const touches = slot(r - 1, c) || slot(r + 1, c) || slot(r, c - 1) || slot(r, c + 1);
      const tooBig =
        ((r === -1 || r === bed.rows) && bed.rows >= maxSize) ||
        ((c === -1 || c === bed.cols) && bed.cols >= maxSize);
      row.push({
        row: r,
        col: c,
        kind: inside || (touches && !tooBig) ? 'add' : 'none',
        planting: null,
      });
    }
    rows.push(row);
  }
  return rows;
}

/** What to tell people when a bed edit fails. */
export function editErrorMessage(e: unknown): Message {
  if (e instanceof ApiError) {
    if (e.code === 'slot_last') return msg('garden.errors.lastSlot');
    if (e.code === 'bed_too_large') return msg('garden.errors.tooLarge', { max: MAX_BED_SIZE });
    if (e.code === 'bed_not_empty') return msg('garden.errors.bedNotEmpty');
  }
  return msg('garden.errors.edit', { detail: messageOf(e) });
}
