/**
 * Rugs in the editor: the Rug starter and its size picks (rugs.ts, edits.ts), the card's flag, and
 * the edits and warning fixes that place a piece for the user, each on its own layer.
 */
import { describe, expect, it } from 'vitest';
import { checkLayout } from '../core/check';
import type { Item, Plan } from '../types';
import { addPiece, changePiece, duplicatePiece, movePiecesInside, PIECE_PRESETS } from './edits';
import { blankPlan, rectOutline, starterPlan } from './plans';
import { defaultRugSize, rugSizes, rugSizeText } from './rugs';
import { otherToMove, warningFix } from './warningFixes';
import { partsOverlap } from '../core/check';
import { itemParts } from '../core/geometry/shapes';

const roomPlan = (w: number, d: number): Plan => ({
  ...blankPlan(),
  rooms: [{ id: 'room-1', outline: rectOutline(w, d), openings: [] }],
});

const rugAt = (x: number, y: number, over: Partial<Item> = {}): Item => ({
  id: 'rug',
  label: 'Rug',
  color: '#fcd34d',
  shape: 'rect',
  width: 8,
  depth: 5,
  rug: true,
  placement: { x, y, rotation: 0 },
  ...over,
});

describe('the Rug starter', () => {
  it('offers the common sizes in the plan’s units, short side first', () => {
    expect(rugSizes('ft-in').map((s) => rugSizeText(s, 'ft-in'))).toEqual([
      "3' × 5'",
      "4' × 6'",
      "5' × 8'",
      "6' × 9'",
      "8' × 10'",
      "9' × 12'",
    ]);
    expect(rugSizes('ft').map((s) => rugSizeText(s, 'ft'))[2]).toBe('5 × 8 ft');
    expect(rugSizes('in').map((s) => rugSizeText(s, 'in'))[2]).toBe('60 × 96 in');
    expect(rugSizes('cm').map((s) => rugSizeText(s, 'cm'))).toEqual([
      '80 × 150 cm',
      '120 × 170 cm',
      '140 × 200 cm',
      '160 × 230 cm',
      '200 × 290 cm',
      '250 × 350 cm',
    ]);
    expect(rugSizeText(rugSizes('m')[3]!, 'm')).toBe('1.6 × 2.3 m');
    for (const u of ['ft-in', 'ft', 'in', 'm', 'cm'] as const) {
      for (const s of rugSizes(u)) expect(s.width).toBeLessThan(s.depth);
    }
    expect(rugSizeText(defaultRugSize('ft-in'), 'ft-in')).toBe("5' × 8'");
    expect(rugSizeText(defaultRugSize('cm'), 'cm')).toBe('160 × 230 cm');
  });

  it('adds a rug in the middle of the room, long side along the room’s longer side', () => {
    expect(PIECE_PRESETS.rug).toMatchObject({ label: 'Rug', rug: true });
    const wide = addPiece(roomPlan(14, 10), '#fcd34d', 'rug', undefined, { width: 5, depth: 8 });
    expect(wide.item).toMatchObject({ label: 'Rug', rug: true, width: 8, depth: 5 });
    expect(wide.item.placement).toEqual({ x: 7, y: 5, rotation: 0 });
    const long = addPiece(roomPlan(10, 14), '#fcd34d', 'rug', undefined, { width: 5, depth: 8 });
    expect(long.item).toMatchObject({ width: 5, depth: 8 });
    expect(long.item.placement).toEqual({ x: 5, y: 7, rotation: 0 });
    // Without a size: 5' x 8'.
    expect(addPiece(roomPlan(12, 12), '#fcd34d', 'rug').item).toMatchObject({ width: 8, depth: 5 });
  });

  it('puts the 5’ × 8’ rug in the sample room in the middle, under the bed, with no warning', () => {
    const { plan, item } = addPiece(starterPlan(), '#fcd34d', 'rug', undefined, {
      width: 5,
      depth: 8,
    });
    expect(item.placement).toEqual({ x: 6, y: 6, rotation: 0 });
    expect(checkLayout(plan).filter((i) => i.ids.includes(item.id))).toEqual([]);
  });

  it('puts a second rug beside the first, not on it; furniture still goes on a rug', () => {
    const first = addPiece(roomPlan(16, 16), '#fcd34d', 'rug', undefined, { width: 5, depth: 8 });
    const second = addPiece(first.plan, '#fcd34d', 'rug', undefined, { width: 3, depth: 5 });
    expect(partsOverlap(itemParts(first.item), itemParts(second.item))).toBe(0);
    const table = addPiece(first.plan, '#93c5fd', 'round-table');
    expect(table.item.placement).toMatchObject({ x: 8, y: 8 });
  });
});

describe('a piece’s rug flag', () => {
  it('is set and cleared from the card, as one edit', () => {
    const plan = starterPlan();
    const on = changePiece(plan, 'item-1', { rug: true });
    expect(on.items[0]).toMatchObject({ id: 'item-1', rug: true });
    const off = changePiece(on, 'item-1', { rug: false });
    expect(off.items[0]).not.toHaveProperty('rug');
    expect(off.items[0]).toEqual(plan.items[0]);
  });
});

describe('edits that place a piece for the user', () => {
  it('copy a rug beside it, as a rug, clear of the rug but not of the furniture', () => {
    const plan = { ...starterPlan(), items: [...starterPlan().items, rugAt(6, 6, { width: 4 })] };
    const d = duplicatePiece(plan, 'rug')!;
    expect(d.item).toMatchObject({ rug: true, width: 4, depth: 5 });
    expect(d.item.placement).toMatchObject({ x: 10, y: 6 });
  });

  it('bring a rug that sticks out back in, as any piece', () => {
    const plan = { ...starterPlan(), items: [...starterPlan().items, rugAt(10, 6)] };
    const next = movePiecesInside(plan);
    expect(next.items.at(-1)!.placement).toEqual({ x: 8, y: 6, rotation: 0 });
    const fix = warningFix(plan, 'rug', 'inside');
    expect(fix?.kind).toBe('moved');
  });

  it('never pick the rug as "the other one" of two pieces that overlap on it', () => {
    const plan = starterPlan();
    const chair = { ...plan.items[5]!, placement: { x: 6, y: 6, rotation: 0 } };
    const big = rugAt(6, 6, { width: 10, depth: 10 });
    const overlapping = {
      ...plan,
      items: [big, ...plan.items.map((i) => (i.id === chair.id ? chair : i))],
    };
    expect(otherToMove(overlapping, chair.id)?.id).toBe('item-1');
    const moved = warningFix(overlapping, chair.id, 'clear');
    expect(moved?.kind).toBe('moved');
    if (moved?.kind === 'moved') {
      expect(moved.plan.items[0]).toEqual(big);
      const issues = checkLayout(moved.plan).filter((i) => i.ids.includes(chair.id));
      expect(issues.filter((i) => i.severity !== 'info')).toEqual([]);
    }
  });
});
