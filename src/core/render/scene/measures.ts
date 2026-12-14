/**
 * Every wall's length on the exported plan, for a floor that is not one rectangle (a rectangle's
 * width and length are the plan's overall dimensions already): a dimension line outside each
 * wall, from corner to corner, with its length beside it, kept clear of the wall's doors and
 * windows (core/geometry/measures.ts, the canvas's rule). A wall another room shares has its length
 * inside the room instead, with no line.
 */
import { sharedStretches } from '../../floor';
import type { Point } from '../../geometry';
import { besideWall, wallMeasures, type WallMeasure } from '../../geometry/measures';
import type { Room } from '../../schema';
import type { UnitSystem } from '../../types';
import { feetToDisplay } from '../../units';
import { measureText } from '../fontMetrics';
import { TEXT, r2, type GroupNode, type PathCommand, type SceneNode, type TextNode } from './nodes';

const FONT = 10.5;
/** From the outside of the wall band to the dimension line. */
const GAP = 9;
/** Half the length of the 45° ticks at the ends of a dimension line. */
const TICK = 3.5;
/** Between a label and anything it keeps clear of, along the wall. */
const CLEAR = 4;

/** Text centred on `c` (plan units), turned `deg` (its baseline is below its middle). */
const textAt = (c: Point, deg: number, text: string): TextNode => {
  const a = (deg * Math.PI) / 180;
  const drop = FONT * 0.35;
  const x = r2(c.x - Math.sin(a) * drop);
  const y = r2(c.y + Math.cos(a) * drop);
  return {
    kind: 'text',
    x,
    y,
    text,
    size: FONT,
    anchor: 'middle',
    fill: TEXT,
    rotate: deg ? { deg, cx: x, cy: y } : undefined,
  };
};

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** A wall the overall dimension above or left of the floor measures already: its whole top or left. */
const overall = (m: WallMeasure, b: { left: number; top: number; right: number; bottom: number }) =>
  (m.normal.y === -1 &&
    same(m.from.y, b.top) &&
    same(Math.min(m.from.x, m.to.x), b.left) &&
    same(Math.max(m.from.x, m.to.x), b.right)) ||
  (m.normal.x === -1 &&
    same(m.from.x, b.left) &&
    same(Math.min(m.from.y, m.to.y), b.top) &&
    same(Math.max(m.from.y, m.to.y), b.bottom));

/**
 * The wall lengths of every room: `outside` (dimension lines, drawn over everything), `inside`
 * (labels on shared walls, drawn under the furniture, as the room names are) and the corners of
 * every outside label, for the drawing's bounds. A wall along the whole top or left of the floor
 * (`floorBox`) is left to the overall dimension there.
 */
export function wallLengthNodes(
  rooms: Room[],
  s: number,
  T: number,
  unitSystem: UnitSystem,
  floorBox: { left: number; top: number; right: number; bottom: number },
): { outside: GroupNode; inside: GroupNode; extent: [number, number][] } {
  const outside: SceneNode[] = [];
  const inside: SceneNode[] = [];
  const extent: [number, number][] = [];
  const floor = { rooms };
  const at = (m: WallMeasure, t: number, d: number): Point => {
    const p = besideWall(m, t, d / s);
    return { x: p.x * s, y: p.y * s };
  };
  for (const room of rooms) {
    const widths = new Map<number, number>();
    const textOf = (length: number) => feetToDisplay(length, unitSystem);
    const measures = wallMeasures(room, {
      half: (length) => {
        const w = measureText(textOf(length), FONT);
        widths.set(length, w);
        return (w / 2 + CLEAR) / s;
      },
      floor: rooms,
      shared:
        rooms.length > 1
          ? (w) => sharedStretches(floor, room, w).map((x) => [x.from, x.to] as const)
          : undefined,
    });
    for (const m of measures) {
      if (!m.fits || (m.side === 'outside' && overall(m, floorBox))) continue;
      const text = textOf(m.length);
      const w = widths.get(m.length) ?? measureText(text, FONT);
      const attrs = { room: room.id, wall: String(m.wall), side: m.side };
      if (m.side === 'inside') {
        // Just inside the thin shared wall.
        const c = at(m, m.at, T / 4 + 3 + FONT * 0.45);
        inside.push({
          kind: 'group',
          role: 'wall-length',
          attrs,
          children: [textAt(c, m.angle, text)],
        });
        continue;
      }
      const line = T + GAP;
      const p0 = at(m, 0, line);
      const p1 = at(m, m.length, line);
      const e0 = at(m, 0, T + 2);
      const e1 = at(m, m.length, T + 2);
      const f0 = at(m, 0, line + 3);
      const f1 = at(m, m.length, line + 3);
      // Architectural ticks: 45° across the line at both ends.
      const tick = {
        x: ((m.along.x + m.normal.x) * TICK) / Math.SQRT2,
        y: ((m.along.y + m.normal.y) * TICK) / Math.SQRT2,
      };
      const d: PathCommand[] = [
        ['M', r2(p0.x), r2(p0.y)],
        ['L', r2(p1.x), r2(p1.y)],
        ['M', r2(e0.x), r2(e0.y)],
        ['L', r2(f0.x), r2(f0.y)],
        ['M', r2(e1.x), r2(e1.y)],
        ['L', r2(f1.x), r2(f1.y)],
        ['M', r2(p0.x - tick.x), r2(p0.y - tick.y)],
        ['L', r2(p0.x + tick.x), r2(p0.y + tick.y)],
        ['M', r2(p1.x - tick.x), r2(p1.y - tick.y)],
        ['L', r2(p1.x + tick.x), r2(p1.y + tick.y)],
      ];
      // Beside the line, away from the room.
      const mid = line + 3 + FONT * 0.45;
      const c = at(m, m.at, mid);
      outside.push({
        kind: 'group',
        role: 'wall-length',
        attrs,
        children: [{ kind: 'path', d, stroke: TEXT, strokeWidth: 0.75 }, textAt(c, m.angle, text)],
      });
      for (const da of [-w / 2, w / 2]) {
        for (const dd of [-FONT / 2, FONT / 2]) {
          const q = at(m, m.at + da / s, mid + dd);
          extent.push([q.x, q.y]);
        }
      }
      extent.push([f0.x, f0.y], [f1.x, f1.y]);
    }
  }
  return {
    outside: { kind: 'group', role: 'wall-lengths', children: outside },
    inside: { kind: 'group', role: 'wall-lengths', attrs: { side: 'inside' }, children: inside },
    extent,
  };
}
