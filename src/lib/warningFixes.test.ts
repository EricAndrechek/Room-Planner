import { describe, expect, it } from 'vitest';
import { loadPlan } from '../core/load';
import type { FurnitureItem, Layout } from '../core/testing/v3/types';
import type { Plan } from '../core/schema';
import { setRoomShape, turnPieceInside } from './edits';
import { boxOf, itemWarnings } from './plans';
import { insideFit, otherToMove, tooBigText, warningFix } from './warningFixes';

const toPlan = (layout: Layout): Plan => {
  const r = loadPlan(layout, 'strict', { lengthsInFeet: true });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.plan;
};

const piece = (p: Partial<FurnitureItem> & Pick<FurnitureItem, 'id'>): FurnitureItem => ({
  label: `Piece ${p.id}`,
  width: 2,
  height: 2,
  x: 1,
  y: 1,
  rotation: 0,
  color: '#93c5fd',
  ...p,
});

/** A 12 ft wide, 8 ft long room with these pieces. */
const room = (items: FurnitureItem[], width = 12, height = 8): Plan =>
  toPlan({ roomDims: { width, height }, doors: [], windows: [], items });

const item = (plan: Plan, id: string) => plan.items.find((i) => i.id === id)!;

describe('insideFit: what brings a piece outside its room back in', () => {
  it('a piece that fits as it is: "Move inside"', () => {
    const plan = room([piece({ id: 1, x: 11, width: 2 })]);
    expect(insideFit(plan, item(plan, 'item-1'))).toEqual({ fix: 'inside' });
  });

  it('too long as it is, fits turned a quarter: "Turn it 90°", and by how much', () => {
    // 6 wide and 9'6" long in a room 8 ft long; turned, 9'6" across a room 12 ft wide.
    const plan = room([piece({ id: 1, width: 6, height: 9.5, x: 3, y: 0 })]);
    const fit = insideFit(plan, item(plan, 'item-1'));
    expect(fit?.fix).toBe('rotate');
    if (fit?.fix !== 'rotate') return;
    expect(fit.tooBig.longer).toBeCloseTo(1.5, 9);
    expect(fit.tooBig.wider).toBeLessThan(0);
    expect(tooBigText(fit.tooBig, 'ft-in')).toBe(`It is 1'6" longer than the room.`);

    const turned = turnPieceInside(plan, 'item-1');
    const t = item(turned, 'item-1');
    expect(t.placement?.rotation).toBe(90);
    expect(itemWarnings(turned).get('item-1')?.outOfBounds).toBe(false);
  });

  it('too big both ways: "Change its size", at the side that is too big by most', () => {
    const plan = room([piece({ id: 1, width: 13, height: 13, x: 0, y: 0 })]);
    const fit = insideFit(plan, item(plan, 'item-1'));
    expect(fit).toMatchObject({ fix: 'resize', field: 'depth' });
    if (fit?.fix !== 'resize') return;
    expect(fit.tooBig.wider).toBeCloseTo(1, 9);
    expect(fit.tooBig.longer).toBeCloseTo(5, 9);
    expect(tooBigText(fit.tooBig, 'ft-in')).toBe(`It is 1' wider and 5' longer than the room.`);
    expect(tooBigText(fit.tooBig, 'cm')).toBe(
      'It is 30.5 cm wider and 152.4 cm longer than the room.',
    );
  });

  it('the size field follows the turn: a piece turned 90° is too long by its width', () => {
    // 13 wide, 2 deep, turned 90°: 13 ft along a room 8 ft long, and 13 across a room 12 wide.
    const plan = room([piece({ id: 1, width: 13, height: 2, x: 0, y: 3, rotation: 90 })]);
    const fit = insideFit(plan, item(plan, 'item-1'));
    expect(fit).toMatchObject({ fix: 'resize', field: 'width' });
  });

  it('only a little too big: "a little", not a rounded 0', () => {
    expect(tooBigText({ wider: 0.01, longer: -1 }, 'ft-in')).toBe(
      'It is a little wider than the room.',
    );
  });

  describe('in an L-shaped room, the shape decides (not just its box)', () => {
    // 12 x 10 with a 5 x 4 cut out of the bottom right: a 12 x 6 band over a 7 x 4 one.
    const L = { width: 12, height: 10, corner: 'br', cutWidth: 5, cutHeight: 4 } as const;
    const inL = (p: FurnitureItem) => setRoomShape(room([p], 12, 10), { kind: 'l', l: L });

    it('fits only turned: "Turn it 90°", said as not fitting the shape', () => {
      // 9 x 6'6" fits neither the 12 x 6 band nor the 7 wide part; 6'6" x 9 fits the 7 x 10 part.
      const plan = inL(piece({ id: 1, width: 9, height: 6.5, x: 3, y: 3.5 }));
      expect(itemWarnings(plan).get('item-1')?.outOfBounds).toBe(true);
      const fit = insideFit(plan, item(plan, 'item-1'));
      expect(fit?.fix).toBe('rotate');
      if (fit?.fix !== 'rotate') return;
      expect(tooBigText(fit.tooBig, 'ft-in')).toBe("It doesn't fit the room's shape as it is.");
      const r = warningFix(plan, 'item-1', 'rotate');
      expect(r?.kind).toBe('moved');
      if (r?.kind !== 'moved') return;
      expect(itemWarnings(r.plan).get('item-1')?.outOfBounds).toBe(false);
      expect(r.event).toEqual({ fix: 'inside', option: 'rotate', ok: true, outcome: 'fixed' });
    });

    it('fits neither way: "Change its size", its longer side', () => {
      const plan = inL(piece({ id: 1, width: 11, height: 7, x: 0.5, y: 2 }));
      expect(insideFit(plan, item(plan, 'item-1'))).toMatchObject({
        fix: 'resize',
        field: 'width',
      });
    });
  });
});

describe('otherToMove: the piece "Move the other one" moves', () => {
  it('the one it overlaps most, never a locked one', () => {
    const plan = room([
      piece({ id: 1, x: 2, y: 2, width: 3, height: 3 }),
      // Overlaps piece 1 by half a foot, piece 3 by more.
      piece({ id: 2, x: 4.5, y: 2, width: 3, height: 2 }),
      piece({ id: 3, x: 6, y: 2, width: 3, height: 3 }),
    ]);
    expect(otherToMove(plan, 'item-2')?.id).toBe('item-3');
    const locked = { ...plan, items: plan.items.map((i) => ({ ...i, locked: i.id === 'item-3' })) };
    expect(otherToMove(locked, 'item-2')?.id).toBe('item-1');
    const both = { ...plan, items: plan.items.map((i) => ({ ...i, locked: i.id !== 'item-2' })) };
    expect(otherToMove(both, 'item-2')).toBeNull();
    // A piece that overlaps nothing has no other one.
    expect(otherToMove(room([piece({ id: 1 })]), 'item-1')).toBeNull();
  });
});

describe('warningFix', () => {
  const overlapping = () =>
    room([
      piece({ id: 1, label: 'Sofa', x: 3, y: 3, width: 6, height: 3 }),
      piece({ id: 2, label: 'Chair', x: 5, y: 4, width: 2, height: 2 }),
    ]);

  it('"Move the other one" moves the other piece to a clear spot and leaves this one', () => {
    const plan = overlapping();
    const r = warningFix(plan, 'item-2', 'other');
    expect(r?.kind).toBe('moved');
    if (r?.kind !== 'moved') return;
    expect(r.moved.id).toBe('item-1');
    expect(r.done).toBe('moved out of the way');
    expect(item(r.plan, 'item-2')).toEqual(item(plan, 'item-2'));
    expect(boxOf(item(r.plan, 'item-1'))).not.toEqual(boxOf(item(plan, 'item-1')));
    expect(itemWarnings(r.plan).get('item-2')?.collision).toBe(false);
    expect(r.event).toEqual({ fix: 'clear', option: 'other', ok: true, outcome: 'fixed' });
  });

  it('"Move this one" moves this piece; a locked one is refused, but can still move the other', () => {
    const plan = overlapping();
    const r = warningFix(plan, 'item-2', 'clear');
    expect(r?.kind === 'moved' && r.moved.id).toBe('item-2');
    expect(r?.event.option).toBe('this');

    const locked = { ...plan, items: plan.items.map((i) => ({ ...i, locked: i.id === 'item-2' })) };
    const refused = warningFix(locked, 'item-2', 'clear');
    expect(refused).toMatchObject({ kind: 'failed', event: { ok: false, outcome: 'locked' } });
    expect(warningFix(locked, 'item-2', 'other')).toMatchObject({ kind: 'moved' });
  });

  it('"Move inside" on a piece too big for the room moves nothing and says why', () => {
    const plan = room([piece({ id: 1, width: 13, height: 13, x: -0.5, y: -0.5 })]);
    expect(warningFix(plan, 'item-1', 'inside')).toMatchObject({
      kind: 'failed',
      failed: "It can't go further in: it is bigger than the room.",
      event: { fix: 'inside', option: 'move', ok: false, outcome: 'too_big' },
    });
    expect(warningFix(plan, 'item-1', 'resize')).toMatchObject({
      kind: 'resize',
      field: 'depth',
      event: { fix: 'inside', option: 'resize', ok: true, outcome: 'size_field' },
    });
  });

  it('"Move inside" on a piece that fits brings it in', () => {
    const plan = room([piece({ id: 1, x: 11, width: 2 })]);
    const r = warningFix(plan, 'item-1', 'inside');
    expect(r).toMatchObject({ kind: 'moved', done: 'moved inside the room' });
    expect(r?.event).toEqual({ fix: 'inside', option: 'move', ok: true, outcome: 'fixed' });
  });
});
