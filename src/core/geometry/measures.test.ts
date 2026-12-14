import { describe, expect, it } from 'vitest';
import type { Opening } from '../schema';
import {
  besideWall,
  clearSpot,
  openingMeasures,
  openingSpans,
  uprightAngle,
  wallMeasures,
} from './measures';
import { lOutline } from './walls';

const rect = (w: number, h: number, x = 0, y = 0) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const opening = (o: Partial<Opening> & Pick<Opening, 'wall' | 'offset' | 'width'>): Opening =>
  ({ id: 'o', kind: 'window', type: 'swing-in', hinge: 'start', ...o }) as Opening;

describe('clearSpot', () => {
  it('keeps the label in the middle when nothing is there', () => {
    expect(clearSpot(12, 1, [])).toBe(6);
    expect(clearSpot(12, 1, [[0, 3]])).toBe(6);
  });

  it('moves it to the clear spot nearest the middle', () => {
    // A window from 4 to 8: the label (2 long) goes just left of it (ties go to the start).
    expect(clearSpot(12, 1, [[4, 8]])).toBe(3);
    expect(clearSpot(12, 1, [[5, 9]])).toBe(4);
    expect(clearSpot(12, 1, [[3, 7]])).toBe(8);
  });

  it('finds no spot on a stretch too short or taken all along', () => {
    expect(clearSpot(1.5, 1, [])).toBeNull();
    expect(clearSpot(12, 1, [[0, 12]])).toBeNull();
    expect(
      clearSpot(12, 1, [
        [0, 5.5],
        [6.5, 12],
      ]),
    ).toBeNull();
  });

  it('uses the ends of the stretch', () => {
    expect(clearSpot(12, 1, [[2, 12]])).toBe(1);
    expect(clearSpot(12, 1, [[2.5, 12]])).toBe(1.5);
  });
});

describe('openingSpans', () => {
  const outline = rect(12, 10);

  it('is each opening on the wall, in the wall frame from its start corner', () => {
    const room = {
      outline,
      openings: [
        opening({ wall: 0, offset: 4, width: 4 }),
        // The bottom wall runs right to left: its offset is from the bottom-right corner.
        opening({ wall: 2, offset: 2, width: 3, kind: 'door' }),
      ],
    };
    expect(openingSpans(room, 0)).toEqual([{ span: [4, 8], outside: false }]);
    expect(openingSpans(room, 1)).toEqual([]);
    expect(openingSpans(room, 2)).toEqual([{ span: [2, 5], outside: false }]);
  });

  it('takes in all the wall a door swinging out sweeps past', () => {
    const door = (swingAngle?: 90 | 180) => ({
      outline,
      openings: [
        opening({ wall: 0, offset: 4, width: 3, kind: 'door', type: 'swing-out', swingAngle }),
      ],
    });
    expect(openingSpans(door(), 0)).toEqual([{ span: [4, 7], outside: true }]);
    // Open flat against the wall, the leaf lies a door's width past its hinge (the start side).
    const [lo, hi] = openingSpans(door(180), 0)[0]!.span;
    expect(lo).toBeCloseTo(1, 9);
    expect(hi).toBeCloseTo(7, 9);
  });
});

describe('uprightAngle', () => {
  it('runs text along a wall without turning it upside down', () => {
    expect(uprightAngle({ x: 1, y: 0 })).toBe(0);
    expect(uprightAngle({ x: -1, y: 0 })).toBe(0);
    expect(uprightAngle({ x: 0, y: 1 })).toBe(-90);
    expect(uprightAngle({ x: 0, y: -1 })).toBe(-90);
    expect(uprightAngle({ x: -Math.SQRT1_2, y: Math.SQRT1_2 })).toBeCloseTo(-45, 9);
    expect(uprightAngle({ x: Math.SQRT1_2, y: Math.SQRT1_2 })).toBeCloseTo(45, 9);
  });
});

describe('wallMeasures', () => {
  const half = () => 0.5;

  it('labels every wall of a rectangle outside it, in the middle', () => {
    const ms = wallMeasures({ outline: rect(12, 10), openings: [] }, { half });
    expect(ms.map((m) => [m.wall, m.length, m.side, m.at, m.angle])).toEqual([
      [0, 12, 'outside', 6, 0],
      [1, 10, 'outside', 5, -90],
      [2, 12, 'outside', 6, 0],
      [3, 10, 'outside', 5, -90],
    ]);
    expect(ms.map((m) => m.normal)).toEqual([
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ]);
    // 1 ft out from the middle of the top wall, and of the right one.
    expect(besideWall(ms[0]!, ms[0]!.at, 1)).toEqual({ x: 6, y: -1 });
    expect(besideWall(ms[1]!, ms[1]!.at, 1)).toEqual({ x: 13, y: 5 });
  });

  it('keeps a label clear of doors swinging out, or of every door and window', () => {
    const room = {
      outline: rect(12, 10),
      openings: [
        opening({ wall: 0, offset: 4, width: 4 }),
        opening({ wall: 2, offset: 4.5, width: 3, kind: 'door', type: 'swing-out' }),
      ],
    };
    const ms = wallMeasures(room, { half });
    // The window is in the wall, the door swings out across the label's spot.
    expect(ms[0]).toMatchObject({ side: 'outside', at: 6, fits: true });
    expect(ms[2]!.at).toBe(4);
    const all = wallMeasures(room, { half, allOpenings: true });
    expect(all[0]!.at).toBe(3.5);
    expect(all[2]!.at).toBe(4);
  });

  it('labels every wall of an L, and says which labels do not fit', () => {
    const outline = lOutline({ width: 14, height: 12, corner: 'tr', cutWidth: 5, cutHeight: 0.75 });
    const ms = wallMeasures({ outline, openings: [] }, { half });
    expect(ms.map((m) => m.length)).toEqual([9, 0.75, 5, 11.25, 14, 12]);
    expect(ms.map((m) => m.fits)).toEqual([true, false, true, true, true, true]);
    expect(ms.every((m) => m.side === 'outside')).toBe(true);
  });

  it('labels a wall another room shares, all or part of it, inside the room', () => {
    // Room a's right wall (wall 1) is shared all along; its bottom wall (wall 2) for 4 of 12 ft.
    const a = { outline: rect(12, 10), openings: [] };
    const shared = (w: number) =>
      w === 1 ? ([[0, 10]] as const) : w === 2 ? ([[0, 4]] as const) : [];
    const ms = wallMeasures(a, { half, shared });
    expect(ms.map((m) => m.side)).toEqual(['outside', 'inside', 'inside', 'outside']);
    expect(ms[1]).toMatchObject({ normal: { x: -1, y: 0 }, at: 5 });
  });

  it('keeps clear of a door the room next door lists on the wall they share', () => {
    const a = { outline: rect(12, 10), openings: [] };
    // b is right of a. Its left wall (wall 3) runs up from (12, 10) to (12, 0), with a door
    // 3.5 to 6.5 up it: 3.5 to 6.5 down a's right wall (wall 1) too.
    const b = {
      outline: rect(8, 10, 12, 0),
      openings: [opening({ wall: 3, offset: 3.5, width: 3, kind: 'door' })],
    };
    expect(openingSpans(a, 1, [a, b])).toEqual([{ span: [3.5, 6.5], outside: false }]);
    const ms = wallMeasures(a, { half, floor: [a, b], shared: (w) => (w === 1 ? [[0, 10]] : []) });
    expect(ms[1]).toMatchObject({ side: 'inside', at: 3 });
  });
});

describe('openingMeasures', () => {
  const room = { outline: rect(12, 10) };

  it('measures from the left corner to the near edge and from the far edge to the right corner', () => {
    const m = openingMeasures(room, { wall: 0, offset: 2, width: 3 });
    expect(m.before).toEqual({ corner: { x: 0, y: 0 }, edge: { x: 2, y: 0 }, length: 2 });
    expect(m.after).toEqual({ corner: { x: 12, y: 0 }, edge: { x: 5, y: 0 }, length: 7 });
  });

  it('measures a bottom wall from its left corner too, as the editor shows it', () => {
    // Offset 2 from the wall's start corner (bottom right): 7 from the bottom-left corner.
    const m = openingMeasures(room, { wall: 2, offset: 2, width: 3 }, 0.5);
    expect(m.before).toEqual({ corner: { x: 0, y: 9.5 }, edge: { x: 7, y: 9.5 }, length: 7 });
    expect(m.after).toEqual({ corner: { x: 12, y: 9.5 }, edge: { x: 10, y: 9.5 }, length: 2 });
  });

  it('measures a side wall from its top corner, and never past the wall', () => {
    const m = openingMeasures(room, { wall: 3, offset: 0, width: 12 });
    expect(m.before.length).toBe(0);
    expect(m.after.length).toBe(0);
    expect(m.before.corner).toEqual({ x: 0, y: 0 });
    expect(m.after.corner).toEqual({ x: 0, y: 10 });
  });
});
