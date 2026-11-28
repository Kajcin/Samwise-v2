// Port of the shape steps of ../Samwise/supabase/tests/sql/0018_bed_editing.test.sql
// (steps 1-6 and 9), on the pure shape functions. A plant sits in the bed and must follow
// every shift.
import { describe, expect, it } from 'vitest';
import {
  addSlot,
  hasSlot,
  removeSlot,
  slotCount,
  type Position,
  type Shape,
  type ShapeResult,
} from '../src/garden/shape.js';

/** Applies a change, moving `plant` along; fails the test on a refusal. */
function apply(result: ShapeResult, plant: Position): [Shape, Position] {
  if ('error' in result) throw new Error(`refused: ${result.error}`);
  return [result.shape, [plant[0] + result.shift[0], plant[1] + result.shift[1]]];
}

/** "rows x cols gaps", as the old test printed it. */
function describeShape(shape: Shape) {
  const gaps = shape.gaps.map(([r, c]) => `[${r}, ${c}]`).join(' ') || '-';
  return `${shape.rows}x${shape.cols} ${gaps}`;
}

describe('bed shape (old test 0018)', () => {
  it('grows, fills gaps, refuses bad slots and trims, moving the plant along', () => {
    // A 2 × 2 bed with a plant in the bottom-right corner.
    let shape: Shape = { rows: 2, cols: 2, gaps: [] };
    let plant: Position = [1, 1];

    // 1. Above the top row: the box grows, everything moves down.
    [shape, plant] = apply(addSlot(shape, -1, 0), plant);
    expect(describeShape(shape)).toBe('3x2 [0, 1]');
    expect(plant).toEqual([2, 1]);

    // 2. Left of the box: everything moves right.
    [shape, plant] = apply(addSlot(shape, 2, -1), plant);
    expect(describeShape(shape)).toBe('3x3 [0, 0] [0, 2] [1, 0]');
    expect(plant).toEqual([2, 2]);

    // 3. Below and on the right: the box grows, nothing moves.
    [shape, plant] = apply(addSlot(shape, 3, 2), plant);
    [shape, plant] = apply(addSlot(shape, 1, 3), plant);
    expect(describeShape(shape)).toBe(
      '4x4 [0, 0] [0, 2] [0, 3] [1, 0] [2, 3] [3, 0] [3, 1] [3, 3]',
    );
    expect(plant).toEqual([2, 2]);

    // 4. A gap inside becomes a slot again.
    [shape, plant] = apply(addSlot(shape, 1, 0), plant);
    expect(describeShape(shape)).toBe('4x4 [0, 0] [0, 2] [0, 3] [2, 3] [3, 0] [3, 1] [3, 3]');

    // 5. Refused: an existing slot, a corner, a far spot.
    expect(addSlot(shape, 1, 1)).toEqual({ error: 'slot_exists' });
    expect(addSlot(shape, -1, -1)).toEqual({ error: 'slot_not_adjacent' });
    expect(addSlot(shape, 0, 5)).toEqual({ error: 'slot_not_adjacent' });

    // 6. Removing slots: the box shrinks when an edge empties, moving everything up or left.
    [shape, plant] = apply(removeSlot(shape, 3, 2), plant); // the only slot in the bottom row
    expect(describeShape(shape)).toBe('3x4 [0, 0] [0, 2] [0, 3] [2, 3]');
    [shape, plant] = apply(removeSlot(shape, 0, 1), plant); // the only slot in the top row
    expect(describeShape(shape)).toBe('2x4 [1, 3]');
    expect(plant).toEqual([1, 2]);

    // (7. The plant's slot goes; the service takes the plant out. See garden.test.ts.)
    [shape] = apply(removeSlot(shape, 1, 2), plant);

    // 9. Down to the last slot.
    expect(describeShape(shape)).toBe('2x4 [1, 2] [1, 3]');
    for (const col of [0, 1, 2]) [shape] = apply(removeSlot(shape, 0, col), plant);
    expect(removeSlot(shape, 0, 0)).toEqual({ error: 'slot_not_found' });
    // The top row empties: it goes, and so do the two right columns, all gaps once it has.
    [shape] = apply(removeSlot(shape, 0, 3), plant);
    expect(describeShape(shape)).toBe('1x2 -');
    [shape] = apply(removeSlot(shape, 0, 0), plant);
    expect(describeShape(shape)).toBe('1x1 -');
    expect(removeSlot(shape, 0, 0)).toEqual({ error: 'slot_last' });
  });

  it('refuses to grow a box beyond 20 rows or columns, but grows the other way', () => {
    const tall: Shape = { rows: 20, cols: 1, gaps: [] };
    expect(addSlot(tall, 20, 0)).toEqual({ error: 'bed_too_large' });
    expect(addSlot(tall, -1, 0)).toEqual({ error: 'bed_too_large' });
    const wider = addSlot(tall, 0, 1);
    expect('error' in wider).toBe(false);
  });

  it('removing the left column moves everything left', () => {
    const shape: Shape = { rows: 1, cols: 3, gaps: [] };
    const result = removeSlot(shape, 0, 0);
    expect(result).toEqual({ shape: { rows: 1, cols: 2, gaps: [] }, shift: [0, -1] });
  });

  it('counts slots and knows gaps from slots', () => {
    const shape: Shape = { rows: 2, cols: 3, gaps: [[0, 1]] };
    expect(slotCount(shape)).toBe(5);
    expect(hasSlot(shape, 0, 1)).toBe(false);
    expect(hasSlot(shape, 1, 2)).toBe(true);
    expect(hasSlot(shape, 2, 0)).toBe(false);
    expect(hasSlot(shape, 0, -1)).toBe(false);
  });
});
