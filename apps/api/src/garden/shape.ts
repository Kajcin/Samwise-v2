// A bed's shape: its rows × cols box and the gaps in it. Pure functions, ported from the old
// SQL functions add_bed_slot, remove_bed_slot, trim_bed and bed_line_gaps (migration 0018).
import { MAX_BED_SIZE, type GardenError } from '@samwise/shared';

export type Position = [row: number, col: number];

export interface Shape {
  rows: number;
  cols: number;
  /** Positions in the box that aren't part of the bed. */
  gaps: Position[];
}

/** The new shape, and how far everything in the bed moved (plantings follow it). */
export interface ShapeChange {
  shape: Shape;
  shift: Position;
}

export type ShapeResult = ShapeChange | { error: GardenError };

/** Whether (row, col) is a slot: inside the box and not a gap. */
export function hasSlot(shape: Shape, row: number, col: number): boolean {
  return (
    row >= 0 &&
    row < shape.rows &&
    col >= 0 &&
    col < shape.cols &&
    !shape.gaps.some(([r, c]) => r === row && c === col)
  );
}

export function slotCount(shape: Shape): number {
  return shape.rows * shape.cols - shape.gaps.length;
}

/** Gaps sorted by row, then column, so equal shapes compare equal. */
function sorted(gaps: Position[]): Position[] {
  return [...gaps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function shifted(gaps: Position[], dr: number, dc: number): Position[] {
  return gaps.map(([r, c]) => [r + dr, c + dc]);
}

/** A whole row (`row` set) or column of gaps, except at index `except`. */
function lineGaps(length: number, line: { row: number } | { col: number }, except: number) {
  const gaps: Position[] = [];
  for (let i = 0; i < length; i++) {
    if (i === except) continue;
    gaps.push('row' in line ? [line.row, i] : [i, line.col]);
  }
  return gaps;
}

/**
 * Adds a slot: a gap inside the box becomes a slot; a position just outside it (touching a
 * slot, not diagonally) grows the box by a row or column, whose other positions are gaps.
 * Growing up or left moves everything down or right.
 */
export function addSlot(shape: Shape, row: number, col: number): ShapeResult {
  const { rows, cols, gaps } = shape;
  if (hasSlot(shape, row, col)) return { error: 'slot_exists' };

  if (row >= 0 && row < rows && col >= 0 && col < cols) {
    const rest = gaps.filter(([r, c]) => r !== row || c !== col);
    return { shape: { rows, cols, gaps: sorted(rest) }, shift: [0, 0] };
  }

  const touchesSlot =
    hasSlot(shape, row - 1, col) ||
    hasSlot(shape, row + 1, col) ||
    hasSlot(shape, row, col - 1) ||
    hasSlot(shape, row, col + 1);
  if (!touchesSlot) return { error: 'slot_not_adjacent' };
  if (
    ((row === -1 || row === rows) && rows >= MAX_BED_SIZE) ||
    ((col === -1 || col === cols) && cols >= MAX_BED_SIZE)
  ) {
    return { error: 'bed_too_large' };
  }

  if (row === -1) {
    const moved = [...shifted(gaps, 1, 0), ...lineGaps(cols, { row: 0 }, col)];
    return { shape: { rows: rows + 1, cols, gaps: sorted(moved) }, shift: [1, 0] };
  }
  if (row === rows) {
    const grown = [...gaps, ...lineGaps(cols, { row: rows }, col)];
    return { shape: { rows: rows + 1, cols, gaps: sorted(grown) }, shift: [0, 0] };
  }
  if (col === -1) {
    const moved = [...shifted(gaps, 0, 1), ...lineGaps(rows, { col: 0 }, row)];
    return { shape: { rows, cols: cols + 1, gaps: sorted(moved) }, shift: [0, 1] };
  }
  // col === cols
  const grown = [...gaps, ...lineGaps(rows, { col: cols }, row)];
  return { shape: { rows, cols: cols + 1, gaps: sorted(grown) }, shift: [0, 0] };
}

/**
 * Removes a slot (it becomes a gap), then trims the box: while an edge row or column is
 * all gaps, it goes. Trimming the top or left moves everything up or left.
 * The last slot can't be removed.
 */
export function removeSlot(shape: Shape, row: number, col: number): ShapeResult {
  if (!hasSlot(shape, row, col)) return { error: 'slot_not_found' };
  if (slotCount(shape) <= 1) return { error: 'slot_last' };

  let { rows, cols } = shape;
  let gaps: Position[] = [...shape.gaps, [row, col]];
  const shift: Position = [0, 0];
  const count = (pred: (p: Position) => boolean) => gaps.filter(pred).length;

  for (;;) {
    if (count(([r]) => r === 0) === cols) {
      gaps = shifted(
        gaps.filter(([r]) => r !== 0),
        -1,
        0,
      );
      rows--;
      shift[0]--;
    } else if (count(([r]) => r === rows - 1) === cols) {
      const last = rows - 1;
      gaps = gaps.filter(([r]) => r !== last);
      rows--;
    } else if (count(([, c]) => c === 0) === rows) {
      gaps = shifted(
        gaps.filter(([, c]) => c !== 0),
        0,
        -1,
      );
      cols--;
      shift[1]--;
    } else if (count(([, c]) => c === cols - 1) === rows) {
      const last = cols - 1;
      gaps = gaps.filter(([, c]) => c !== last);
      cols--;
    } else {
      break;
    }
  }
  return { shape: { rows, cols, gaps: sorted(gaps) }, shift };
}
