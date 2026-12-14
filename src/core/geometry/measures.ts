/**
 * Measurements drawn on the plan, by the canvas and the export alike: every wall's length, labelled
 * outside the room (inside it on a wall another room shares), kept clear of the doors and windows
 * on the wall; and a door's or window's distances to both ends of its wall.
 * Everything is in floor units; how far from the wall a label sits is the caller's (the canvas
 * keeps it a fixed size on screen, the export a fixed size on the page).
 */
import type { Opening, Room } from '../schema';
import type { Point } from './index';
import { openingDoorGeometry } from './doors';
import { frameAt, openingInFrame, wallFrame, type WallFrame } from './walls';

type Outline = Pick<Room, 'outline'>;
/** A stretch along a wall, in its frame (from its start corner). */
export type Span = readonly [number, number];

const EPS = 1e-9;

/**
 * Where along a stretch `length` long a label `2 * half` long goes: in the middle if it is clear
 * there, else at the clear spot nearest the middle (wholly on the stretch, overlapping none of
 * `blocked`). Null when there is no such spot.
 */
export function clearSpot(length: number, half: number, blocked: readonly Span[]): number | null {
  const lo = half;
  const hi = length - half;
  if (hi < lo - EPS) return null;
  // Where the label's middle cannot be: each blocked stretch, widened by half the label.
  const bad = blocked
    .map(([a, b]) => [Math.min(a, b) - half, Math.max(a, b) + half] as const)
    .filter(([a, b]) => b > lo + EPS && a < hi - EPS);
  const clear = (c: number) => bad.every(([a, b]) => c <= a + EPS || c >= b - EPS);
  const mid = length / 2;
  if (clear(mid)) return mid;
  let best: number | null = null;
  for (const c of [lo, hi, ...bad.flat()]) {
    if (c < lo - EPS || c > hi + EPS || !clear(c)) continue;
    if (best === null || Math.abs(c - mid) < Math.abs(best - mid) - EPS) best = c;
  }
  return best;
}

/** Where along its wall (in the wall's frame) a point is. */
const alongWall = (f: WallFrame, p: Point) =>
  (p.x - f.origin.x) * f.along.x + (p.y - f.origin.y) * f.along.y;
/** How far a point is from a wall's line. */
const offWall = (f: WallFrame, p: Point) =>
  Math.abs((p.x - f.origin.x) * f.inward.x + (p.y - f.origin.y) * f.inward.y);

/** A stretch of wall a door or window takes up, and whether it is drawn outside the room too. */
export interface OpeningSpan {
  span: Span;
  /** A door of the room's own that swings out of it. */
  outside: boolean;
}

/**
 * The stretches of wall `wall` that doors and windows take up, in the wall's frame: every opening
 * on that line, its own or one a room next door lists on the wall they share, with all the wall a
 * door's leaves sweep past (a door open flat against the wall reaches past its opening).
 */
export function openingSpans(
  room: Pick<Room, 'outline' | 'openings'>,
  wall: number,
  floor: readonly Pick<Room, 'outline' | 'openings'>[] = [room],
): OpeningSpan[] {
  const f = wallFrame(room, wall);
  const out: OpeningSpan[] = [];
  for (const q of floor.includes(room) ? floor : [room, ...floor]) {
    for (const o of q.openings) {
      if (q === room ? o.wall !== wall : o.wall < 0 || o.wall >= q.outline.length) continue;
      const { frame, position, width } = openingInFrame(q, o);
      const ends = [frameAt(frame, position, 0), frameAt(frame, position + width, 0)];
      if (ends.some((p) => offWall(f, p) > 1e-6)) continue;
      let outside = false;
      if (o.kind === 'door') {
        const g = openingDoorGeometry(q, o);
        for (const l of g.leaves) ends.push(l.hinge, l.closedEnd, l.openEnd);
        outside = q === room && g.side === 'outside';
      }
      const ts = ends.map((p) => alongWall(f, p));
      const lo = Math.min(...ts);
      const hi = Math.max(...ts);
      if (hi > 1e-9 && lo < f.length - 1e-9) out.push({ span: [lo, hi], outside });
    }
  }
  return out;
}

/** A wall's length as the plan labels it. */
export interface WallMeasure {
  wall: number;
  length: number;
  /** The wall's corners, in outline order. */
  from: Point;
  to: Point;
  /** Unit vector from `from` to `to`. */
  along: Point;
  /** Which side of the wall the label is on, and the unit normal pointing that way. */
  side: 'outside' | 'inside';
  normal: Point;
  /** The label's middle, along the wall from `from`. */
  at: number;
  /** Whether the whole label fits along the wall. */
  fits: boolean;
  /** The label's turn (degrees, clockwise): along the wall and never upside down, in [-90, 90). */
  angle: number;
}

/** The turn of text running along `along`, kept readable: in [-90, 90). */
export const uprightAngle = (along: Point): number => {
  const deg = (Math.atan2(along.y, along.x) * 180) / Math.PI;
  const a = deg >= 90 - EPS ? deg - 180 : deg < -90 - EPS ? deg + 180 : deg;
  return Math.round(a * 1e6) / 1e6 + 0;
};

/**
 * Every wall of a room with where its length label goes: outside the room, at the spot nearest the
 * wall's middle clear of the doors that swing out there (or of every door and window on it, with
 * `allOpenings`); on a wall another room shares (any of it, so nothing is drawn through the room
 * next door), inside the room instead, clear of every door and window on it (`openingSpans`). A
 * label with no clear spot stays in the middle.
 */
export function wallMeasures(
  room: Pick<Room, 'outline' | 'openings'>,
  options: {
    /** Half the label's length along the wall, for a wall this long. */
    half: (length: number) => number;
    /** Every room on the floor (their doors on a shared wall are kept clear of too). */
    floor?: readonly Pick<Room, 'outline' | 'openings'>[];
    /** The stretches of a wall another room shares (in the wall's frame). */
    shared?: (wall: number) => readonly Span[];
    /** Keep outside labels clear of every door and window too (the canvas, whose handles stick out of the wall). */
    allOpenings?: boolean;
  },
): WallMeasure[] {
  const out: WallMeasure[] = [];
  for (let i = 0; i < room.outline.length; i++) {
    const f = wallFrame(room, i);
    if (f.length <= EPS) continue;
    const half = options.half(f.length);
    const side: WallMeasure['side'] = options.shared?.(i).length ? 'inside' : 'outside';
    const spans = openingSpans(room, i, options.floor)
      .filter((o) => side === 'inside' || options.allOpenings || o.outside)
      .map((o) => o.span);
    const at = clearSpot(f.length, half, spans);
    out.push({
      wall: i,
      length: f.length,
      from: f.origin,
      to: frameAt(f, f.length, 0),
      along: f.along,
      side,
      normal: side === 'outside' ? { x: -f.inward.x + 0, y: -f.inward.y + 0 } : f.inward,
      at: at ?? f.length / 2,
      fits: f.length >= 2 * half - EPS,
      angle: uprightAngle(f.along),
    });
  }
  return out;
}

/** A point `d` from a wall on its label's side, `t` along it. */
export const besideWall = (m: WallMeasure, t: number, d: number): Point => ({
  x: m.from.x + m.along.x * t + m.normal.x * d + 0,
  y: m.from.y + m.along.y * t + m.normal.y * d + 0,
});

/** A distance along a wall, from one of its corners to an edge of an opening. */
export interface EdgeDistance {
  /** The corner, and the edge of the opening, `inset` into the room. */
  corner: Point;
  edge: Point;
  length: number;
}

/**
 * Where a door or window is on its wall: from the corner its position is measured from (the start
 * of the wall's drawing frame: its left end, or its top end for an upright wall) to its near edge
 * (`before`), and from its far edge to the other corner (`after`), as lines `inset` into the room.
 */
export function openingMeasures(
  room: Outline,
  o: Pick<Opening, 'wall' | 'offset' | 'width'>,
  inset = 0,
): { before: EdgeDistance; after: EdgeDistance } {
  const { frame, position, width } = openingInFrame(room, o);
  const at = (a: number) => frameAt(frame, a, inset);
  return {
    before: { corner: at(0), edge: at(position), length: position },
    after: {
      corner: at(frame.length),
      edge: at(position + width),
      length: Math.max(0, frame.length - position - width),
    },
  };
}
