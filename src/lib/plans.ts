/**
 * The editor's view of a plan. The app holds a v4 `Plan` (core/schema.ts) in feet: a floor of one
 * or more rooms of any outline, each listed from its top-left corner, with doors and windows on its
 * walls (on a rectangle named top, right, bottom and left, otherwise "Wall 1" to "Wall N"), and
 * pieces by the top-left corner of their unrotated box (docs/design/plan-format.md, section 9:
 * "Rectangles keep the four names"). These helpers translate between the two; nothing here
 * changes what a plan means.
 */
import { checkLayout, type IssueCode } from '../core/check';
import { normalizeDegrees, type ItemWarning } from '../core/geometry';
import { clampCut, defaultCut, itemBox } from '../core/geometry/shapes';
import {
  drawingFrame,
  firstCorner,
  isRectangle,
  offsetFromPosition,
  openingInFrame,
  outlineArea,
  roomBounds,
} from '../core/geometry/walls';
import type { Unit } from '../core/schema';
import { FEET_PER_METER } from '../core/units';
import { planContent } from '../core/summary';
import type { SnapCandidates, SnapPiece } from '../core/snapping';
import { roomSnapLines } from '../core/geometry/corners';
import { floorBounds, roomAt } from '../core/floor';
import type { Id, Item, Opening, Plan, Room, RoomDims, UnitSystem, Wall } from '../types';

export const WALLS: readonly Wall[] = ['top', 'right', 'bottom', 'left'];

export const DEFAULT_PLAN_NAME = 'Untitled';

/** A `width` x `height` rectangle from the origin, clockwise from its top-left corner. */
export const rectOutline = (width: number, height: number): Room['outline'] => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

// --- The starter room -------------------------------------------------------------------------

/** A piece given as the v3 app stored it: the top-left corner of its unrotated box. */
const piece = (
  n: number,
  label: string,
  x: number,
  y: number,
  width: number,
  depth: number,
  color: string,
): Item => ({
  id: `item-${n}`,
  label,
  color,
  shape: 'rect',
  width,
  depth,
  placement: { x: x + width / 2, y: y + depth / 2, rotation: 0 },
});

/**
 * The sample bedroom "Try the example" opens (as "Example bedroom"): a 12' x 12' room with the bed
 * under the window, clear of the door swing, nothing overlapping and everything inside the room
 * (defaults.test.ts). It is the v3 starter room as the 3 -> 4 migration reads it (plans.test.ts).
 */
export const starterPlan = (): Plan => ({
  version: 4,
  name: DEFAULT_PLAN_NAME,
  unit: 'ft',
  rooms: [
    {
      id: 'room-1',
      outline: rectOutline(12, 12),
      openings: [
        {
          id: 'door-1',
          kind: 'door',
          wall: 2,
          offset: 3,
          width: 3,
          type: 'swing-in',
          hinge: 'end',
        },
        {
          id: 'window-1',
          kind: 'window',
          wall: 0,
          offset: 4,
          width: 4,
          type: 'swing-in',
          hinge: 'start',
        },
      ],
    },
  ],
  items: [
    piece(1, 'Bed', 3.5, 0, 5, 6.5, '#93c5fd'),
    piece(2, 'Nightstand', 2, 0, 1.5, 1.5, '#fcd34d'),
    piece(3, 'Nightstand', 8.5, 0, 1.5, 1.5, '#fcd34d'),
    piece(4, 'Dresser', 0, 7, 1.5, 4, '#d8b4fe'),
    piece(5, 'Desk', 10, 6.5, 2, 4, '#6ee7b7'),
    piece(6, 'Chair', 8.3, 7.1, 1.5, 1.5, '#fdba74'),
  ],
});

/**
 * An empty room of the starter size: no doors, windows or furniture. A first visit starts on it,
 * and so does "Start blank".
 */
export const blankPlan = (): Plan => ({
  version: 4,
  name: DEFAULT_PLAN_NAME,
  unit: 'ft',
  rooms: [{ id: 'room-1', outline: rectOutline(12, 12), openings: [] }],
  items: [],
});

/** Nothing in it yet: one room, no doors or windows, no pieces (placed or set aside). */
export const isEmptyPlan = (plan: Pick<Plan, 'rooms' | 'items'>): boolean =>
  plan.rooms.length === 1 && plan.rooms[0]!.openings.length === 0 && plan.items.length === 0;

// --- Rooms ------------------------------------------------------------------------------------

/** The first room (a plan always has at least one). */
export const mainRoom = (plan: Pick<Plan, 'rooms'>): Room => plan.rooms[0]!;

/** The room with this id, or the first room (the id is gone, or none was given). */
export const roomById = (plan: Pick<Plan, 'rooms'>, id?: Id | null): Room =>
  (id != null ? plan.rooms.find((r) => r.id === id) : undefined) ?? plan.rooms[0]!;

/** The room a door or window is in, or undefined. */
export const roomOfOpening = (plan: Pick<Plan, 'rooms'>, id: Id): Room | undefined =>
  plan.rooms.find((r) => r.openings.some((o) => o.id === id));

/** The room a placed piece's centre is in, or null (set aside, or outside every room). */
export const pieceRoom = (plan: Pick<Plan, 'rooms'>, item: Item): Room | null =>
  item.placement ? roomAt(plan, item.placement) : null;

/** A box (feet): its top-left corner and size. */
export interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

const frameOf = (b: { left: number; top: number; right: number; bottom: number }): Frame => ({
  left: b.left,
  top: b.top,
  width: b.right - b.left,
  height: b.bottom - b.top,
});

/** The box a piece's position fields measure from: its room's, else the whole floor's. */
export const pieceFrame = (plan: Pick<Plan, 'rooms'>, item: Item): Frame => {
  const room = pieceRoom(plan, item);
  return frameOf(room ? roomBounds(room) : floorBounds(plan));
};

/** The floor's box: every room together. */
export const floorFrame = (plan: Pick<Plan, 'rooms'>): Frame => frameOf(floorBounds(plan));

/**
 * The wall lines furniture snaps to when that is not just one rectangle at the origin (which
 * snapping knows by its size): every room's walls and centre lines.
 */
export const snapLines = (plan: Pick<Plan, 'rooms'>): SnapCandidates | undefined => {
  const only = plan.rooms.length === 1 ? plan.rooms[0]! : null;
  if (only && isRectangle(only)) {
    const b = roomBounds(only);
    if (b.left === 0 && b.top === 0) return undefined;
  }
  const x: SnapCandidates['x'] = [];
  const y: SnapCandidates['y'] = [];
  for (const r of plan.rooms) {
    const lines = roomSnapLines(r);
    x.push(...lines.x);
    y.push(...lines.y);
  }
  return { x, y };
};

/** A room's width and length (its bounding box). */
export const roomSize = (room: Pick<Room, 'outline'>): RoomDims => {
  const b = roomBounds(room);
  return { width: b.right - b.left, height: b.bottom - b.top };
};

export const doorsOf = (room: Pick<Room, 'openings'>): Opening[] =>
  room.openings.filter((o) => o.kind === 'door');

export const windowsOf = (room: Pick<Room, 'openings'>): Opening[] =>
  room.openings.filter((o) => o.kind === 'window');

/** A room's floor area (square feet): the shoelace formula, so any outline. */
export const roomArea = (room: Pick<Room, 'outline'>): number => outlineArea(room);

/** An area in square feet as shown: square metres for metric units, else square feet. */
export const areaText = (sqft: number, units: UnitSystem): string =>
  units === 'm' || units === 'cm'
    ? `${Math.round((sqft / (FEET_PER_METER * FEET_PER_METER)) * 10) / 10} m²`
    : `${Math.round(sqft * 10) / 10} sq ft`;

/** Every room's floor area together (square feet). */
export const floorArea = (plan: Pick<Plan, 'rooms'>): number =>
  plan.rooms.reduce((sum, r) => sum + outlineArea(r), 0);

// --- Walls -------------------------------------------------------------------------------------

/** A wall's name in a sentence: "top" on a rectangle, otherwise "wall 3" (numbered from 1). */
export const wallName = (room: Pick<Room, 'outline'>, wall: number): string =>
  isRectangle(room) ? (WALLS[wall] ?? 'top') : `wall ${wall + 1}`;

/** A wall's name as a label: "Top" on a rectangle, otherwise "Wall 3". */
export const wallLabel = (room: Pick<Room, 'outline'>, wall: number): string => {
  const name = wallName(room, wall);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** "the top wall" on a rectangle, otherwise "wall 3". */
export const theWall = (room: Pick<Room, 'outline'>, wall: number): string =>
  isRectangle(room) ? `the ${wallName(room, wall)} wall` : wallName(room, wall);

// --- Doors and windows ------------------------------------------------------------------------

/**
 * Where an opening is, in the editor's terms: its wall, `position` from the start of the wall's
 * drawing (its left end, or its top end for an upright wall), and the hinge on the left or right
 * as drawn. Where a wall runs against the drawing (the bottom and left walls of a rectangle,
 * whose outline goes clockwise), `offset` and `hinge` are mirrored.
 */
export interface OpeningPlace {
  wall: number;
  position: number;
  width: number;
  hinge: 'left' | 'right';
}

export const openingPlace = (room: Pick<Room, 'outline'>, o: Opening): OpeningPlace => {
  const { position, width, hingeAtEnd } = openingInFrame(room, o);
  return { wall: o.wall, position, width, hinge: hingeAtEnd ? 'right' : 'left' };
};

/** A corner of a wall as seen on the plan: the end of the wall it is at. */
export type WallEnd = 'left' | 'right' | 'top' | 'bottom';

/**
 * The corners an opening's `position` is measured from (`from`) and towards (`to`), as seen on the
 * plan: left and right on a wall that runs across, top and bottom on one that runs up and down (a
 * steep wall too, whose drawing may start at its bottom end).
 */
export const positionCorners = (
  room: Pick<Room, 'outline'>,
  wall: number,
): { from: WallEnd; to: WallEnd } => {
  const { along } = drawingFrame(room, wall);
  if (Math.abs(along.y) > Math.abs(along.x) + 1e-9) {
    return along.y > 0 ? { from: 'top', to: 'bottom' } : { from: 'bottom', to: 'top' };
  }
  // A drawing frame runs left to right whenever the wall runs across.
  return { from: 'left', to: 'right' };
};

/** The v4 `hinge` for a hinge on the `side` (as drawn) of wall `wall`. */
export const hingeFor = (
  room: Pick<Room, 'outline'>,
  wall: number,
  side: 'left' | 'right',
): Opening['hinge'] => ((side === 'right') !== drawingFrame(room, wall).reversed ? 'end' : 'start');

/** The `wall` and `offset` of an opening at `position` (along the drawing) on `wall`. */
export const placeOn = (
  room: Pick<Room, 'outline'>,
  wall: number,
  position: number,
  width: number,
): Pick<Opening, 'wall' | 'offset'> => ({
  wall,
  offset: offsetFromPosition(room, wall, position, width),
});

/** The index of a rectangle's wall by name. */
export const wallIndex = (wall: Wall): number => WALLS.indexOf(wall);

// --- Pieces ------------------------------------------------------------------------------------

/** A piece's unrotated box: top-left corner, width, depth (as `height`) and rotation. */
export interface PieceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** The piece's box (a piece in the inventory has none: it is given the origin). */
export const boxOf = (item: Item): PieceBox =>
  itemBox(item) ?? { x: 0, y: 0, width: item.width, height: item.depth, rotation: 0 };

/** An edit to a piece in the editor's terms: `x` and `y` are its box's top-left corner. */
export interface PiecePatch {
  label?: string;
  color?: string;
  width?: number;
  depth?: number;
  x?: number;
  y?: number;
  rotation?: number;
  locked?: boolean;
  hidden?: boolean;
  /** A rug or mat (true), or furniture again (false). */
  rug?: boolean;
  /** Another shape in the same box; an L gets `defaultCut` unless `cut` is given. */
  shape?: Item['shape'];
  /** An L's cut, merged into the current one. */
  cut?: Partial<NonNullable<Item['cut']>>;
}

/**
 * `item` with `patch` applied. Changing the size keeps the box's top-left corner where it was (as
 * the size fields always have); the centre is recomputed only when the box changes, so other edits
 * never move a piece by a rounding error. An L's cut is kept inside its box.
 */
export function patchPiece(item: Item, patch: PiecePatch): Item {
  const { x, y, rotation, locked, hidden, rug, shape, cut, ...fields } = patch;
  const next: Item = { ...item, ...fields };
  if (shape !== undefined) next.shape = shape;
  if (next.shape === 'l') {
    const base = item.cut ?? defaultCut(next.width, next.depth);
    next.cut = clampCut(cut ? { ...base, ...cut } : base, next.width, next.depth);
  } else delete next.cut;
  if (
    x !== undefined ||
    y !== undefined ||
    fields.width !== undefined ||
    fields.depth !== undefined
  ) {
    const box = boxOf(item);
    const left = x ?? box.x;
    const top = y ?? box.y;
    next.placement = {
      ...item.placement,
      x: left + next.width / 2,
      y: top + next.depth / 2,
      rotation: item.placement?.rotation ?? 0,
    };
  }
  if (rotation !== undefined) {
    next.placement = {
      ...(next.placement ?? { x: next.width / 2, y: next.depth / 2 }),
      rotation: normalizeDegrees(rotation),
    };
  }
  const flag = (key: 'locked' | 'hidden' | 'rug', on: boolean | undefined) => {
    if (on === undefined) return;
    if (on) next[key] = true;
    else delete next[key];
  };
  flag('locked', locked);
  flag('hidden', hidden);
  flag('rug', rug);
  return next;
}

export type { SnapPiece };

/** A piece as snapping sees it: its box and shape. */
export const snapBox = (item: Item): PieceBox & Pick<SnapPiece, 'shape' | 'cut'> => ({
  ...boxOf(item),
  shape: item.shape,
  ...(item.cut && { cut: item.cut }),
});

/** Placed pieces as the boxes snapping works on. */
export const snapPieces = (plan: Pick<Plan, 'items'>): SnapPiece[] =>
  plan.items
    .filter((i) => i.placement)
    .map((i) => ({ ...snapBox(i), id: i.id, label: i.label, visible: !i.hidden }));

/** Placed, visible pieces: the ones the canvas draws and the checks consider. */
export const shownPieces = (plan: Pick<Plan, 'items'>): Item[] =>
  plan.items.filter((i) => i.placement && !i.hidden);

/** Pieces in the room (shown or not): the furniture list. */
export const placedPieces = (plan: Pick<Plan, 'items'>): Item[] =>
  plan.items.filter((i) => i.placement);

/** Pieces set aside (no `placement`, "the inventory" in the format), in plan order. */
export const inventoryPieces = (plan: Pick<Plan, 'items'>): Item[] =>
  plan.items.filter((i) => !i.placement);

// --- Warnings ----------------------------------------------------------------------------------

const WARNING_CODES: IssueCode[] = [
  'item_outside_room',
  'item_overlap',
  'door_blocked',
  'doorway_blocked',
];

/**
 * Every shown piece's warnings, from the plan check: out of the room and overlapping furniture
 * (red), plus blocking a door or doorway (amber) with the doors concerned.
 */
export function itemWarnings(plan: Plan): Map<Id, ItemWarning> {
  const issues = checkLayout(plan, { codes: WARNING_CODES });
  const warnings = new Map<Id, ItemWarning>();
  for (const item of shownPieces(plan)) {
    warnings.set(item.id, { outOfBounds: false, collision: false });
  }
  for (const issue of issues) {
    const [a, b] = issue.ids as [string, string?];
    const w = warnings.get(a);
    if (!w) continue;
    if (issue.code === 'item_outside_room') w.outOfBounds = true;
    else if (issue.code === 'item_overlap') {
      w.collision = true;
      const other = b === undefined ? undefined : warnings.get(b);
      if (other) other.collision = true;
    } else {
      if (issue.code === 'door_blocked') w.blocksDoor = true;
      else w.blocksDoorway = true;
      w.blocksDoor ??= false;
      w.blocksDoorway ??= false;
      (w.doorIds ??= []).push(b!);
    }
  }
  return warnings;
}

/** Short warning for a piece that blocks a door ("Blocks door" wins over "Blocks doorway"). */
export const doorBlockText = (b: { door: boolean; doorway: boolean }): string =>
  b.door ? 'Blocks door' : 'Blocks doorway';

// --- Documents ---------------------------------------------------------------------------------

/** The unit a plan's lengths are written in for a display unit system (JSON export). */
export const unitFor = (units: UnitSystem): Unit => (units === 'ft-in' ? 'ft' : units);

/** The plan with its name and display unit system: what is stored, shared and exported. */
export const withDoc = (plan: Plan, name: string, unitSystem: UnitSystem): Plan => ({
  ...plan,
  name,
  settings: { ...plan.settings, unitSystem },
});

/** What a plan draws, for "is this the same plan?" (core/summary.ts). */
export { planContent };

export const samePlan = (a: Plan, b: Plan): boolean => planContent(a) === planContent(b);

// --- What this editor can show ---------------------------------------------------------------

/**
 * `plan` in the form the editor works on, or what keeps it from showing the plan. Every room of
 * any outline (the load has made each simple and clockwise) is listed from its top-left corner
 * (`firstCorner`: a rectangle's walls are then top, right, bottom, left), and the whole floor is
 * moved so its bounding box starts at the origin, with everything on it, which changes no drawing;
 * pieces set aside (no `placement`) come along untouched. Pieces of every shape are editable, and
 * so are floors of several rooms (section 3; PR 9).
 */
export function editablePlan(plan: Plan): { ok: true; plan: Plan } | { ok: false; why: string[] } {
  const why: string[] = [];
  if (plan.rooms.length === 0) return { ok: false, why: ['no rooms'] };
  if (plan.rooms.some((r) => r.outline.length < 3)) why.push('a room with fewer than 3 corners');
  if (why.length) return { ok: false, why };

  const f = floorBounds(plan);
  const starts = plan.rooms.map((r) => firstCorner(r.outline));
  if (starts.every((s) => s === 0) && f.left === 0 && f.top === 0) return { ok: true, plan };

  const { left: dx, top: dy } = f;
  const shift = <T extends { x: number; y: number }>(p: T): T => ({
    ...p,
    x: p.x - dx + 0,
    y: p.y - dy + 0,
  });
  return {
    ok: true,
    plan: {
      ...plan,
      rooms: plan.rooms.map((room, k) => {
        const start = starts[k]!;
        const n = room.outline.length;
        const turned = [...room.outline.slice(start), ...room.outline.slice(0, start)];
        return {
          ...room,
          outline: turned.map(shift),
          openings: room.openings.map((o) => ({ ...o, wall: (o.wall - start + n) % n })),
        };
      }),
      items: plan.items.map((i) => (i.placement ? { ...i, placement: shift(i.placement) } : i)),
    },
  };
}
