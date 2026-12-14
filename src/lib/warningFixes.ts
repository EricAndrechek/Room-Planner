/**
 * A warning's one-tap fixes, worked out before they are offered so that the button shown is one
 * that works, and run as one plan change.
 *
 * Why (usage, 2026-11-28 to 12-11): "Move inside" was pressed 99 times and failed 42 times, each
 * time on a piece bigger than its room, where it never could work; so a piece that does not fit as
 * it is gets how much too big it is and what would work ("Turn it 90°", "Change its size"). The
 * overlap fix ran 25 times and was undone 11 times: it moved the piece whose badge was pressed,
 * often when it was the other piece that should move; so an overlap offers both ("Move this one",
 * "Move the other one"). The spot a piece goes to is unchanged: the nearest one where it overlaps
 * nothing and blocks no door (`clearSpot`), which is already the smallest move off the other piece.
 */
import { partInRoom, partsOverlap, piecesOnLayer } from '../core/check';
import { GEOMETRY_EPSILON, normalizeDegrees } from '../core/geometry';
import { itemParts, partsBounds } from '../core/geometry/shapes';
import { roomBounds } from '../core/geometry/walls';
import { moveInside } from '../core/placement';
import { feetToDisplay } from '../core/units';
import type { Id, Item, Plan, Room, UnitSystem } from '../types';
import { homeRoom, movePieceClear, movePieceInside, turnPieceInside } from './edits';
import { itemWarnings } from './plans';

/**
 * A fix on a warning's explanation (and its row on the card): "Move inside" (`inside`), "Turn it
 * 90°" (`rotate`), "Change its size" (`resize`); "Move it out of the way" / "Move it to a free
 * spot" / "Move this one" (`clear`); "Move the other one" (`other`).
 */
export type WarningFix = 'inside' | 'rotate' | 'resize' | 'clear' | 'other';

/** How much bigger a piece's box is than its room's box (feet): across (x), and along (y). */
export interface TooBig {
  wider: number;
  longer: number;
}

/** What brings a piece that is outside its room back in. */
export type InsideFit =
  /** It fits as it is: "Move inside". */
  | { fix: 'inside' }
  /** It fits only turned a quarter: "Turn it 90°" (turned, then moved in). */
  | { fix: 'rotate'; tooBig: TooBig }
  /** It does not fit either way: "Change its size", at the field that is too big. */
  | { fix: 'resize'; tooBig: TooBig; field: 'width' | 'depth' };

const turned = (item: Item): Item =>
  item.placement
    ? {
        ...item,
        placement: { ...item.placement, rotation: normalizeDegrees(item.placement.rotation + 90) },
      }
    : item;

/**
 * Whether "Move inside" brings the piece wholly into `room`: the fix's own move (`moveInside`),
 * then the plan check's own test (`partInRoom`). In a rectangle that is the box comparison; in any
 * other outline (an L, an alcove, angled walls) it is the fix's search for a spot inside, so the
 * room's real shape decides. Other pieces are left out: they change which spot inside the fix
 * picks, not whether there is one. The search is on a grid, so a piece that would fit an odd shape
 * only at an off-grid spot counts as not fitting, which is what the fix would do with it too.
 */
const fitsIn = (item: Item, room: Room): boolean =>
  itemParts(moveInside(item, room)).every((p) => partInRoom(p, room));

/**
 * How much bigger the piece's box (as it is turned) is than its room's box. For a room that is not
 * a rectangle this is the bounding-box comparison: a piece can fit the box and still not the shape
 * (both 0 or less then; see `tooBigText`).
 */
export function tooBig(item: Item, room: Room): TooBig {
  const p = partsBounds(itemParts(item));
  const r = roomBounds(room);
  return {
    wider: p.right - p.left - (r.right - r.left),
    longer: p.bottom - p.top - (r.bottom - r.top),
  };
}

/**
 * The size field to change: the one of the piece's own sides (as it is turned) that adds most to
 * the way it is too big by most; for a piece that fits the box but not the shape, its longer side.
 */
function fieldToChange(item: Item, t: TooBig): 'width' | 'depth' {
  if (t.wider <= GEOMETRY_EPSILON && t.longer <= GEOMETRY_EPSILON) {
    return item.width >= item.depth ? 'width' : 'depth';
  }
  const rad = ((item.placement?.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  // Across the room a piece spans width·cos + depth·sin; along it width·sin + depth·cos.
  return t.wider >= t.longer
    ? item.width * cos >= item.depth * sin
      ? 'width'
      : 'depth'
    : item.width * sin > item.depth * cos
      ? 'width'
      : 'depth';
}

// Asked for on every render of a card that is flagged outside: the answer only changes with the
// piece or the rooms, and in an outline that is not a rectangle it takes a search.
const fitCache = new WeakMap<Item, { rooms: Plan['rooms']; fit: InsideFit | null }>();

/**
 * What brings a placed piece into its room (`homeRoom`): moving it ("Move inside"), else turning
 * it a quarter and moving it, else nothing short of a new size. Null for a piece that is set aside.
 */
export function insideFit(plan: Plan, item: Item): InsideFit | null {
  if (!item.placement || plan.rooms.length === 0) return null;
  const hit = fitCache.get(item);
  if (hit && hit.rooms === plan.rooms) return hit.fit;
  const room = homeRoom(plan, item);
  let fit: InsideFit;
  if (fitsIn(item, room)) fit = { fix: 'inside' };
  else {
    const t = tooBig(item, room);
    fit = fitsIn(turned(item), room)
      ? { fix: 'rotate', tooBig: t }
      : { fix: 'resize', tooBig: t, field: fieldToChange(item, t) };
  }
  fitCache.set(item, { rooms: plan.rooms, fit });
  return fit;
}

/**
 * By how much a piece is too big for its room, in the plan's units: "It is 8" wider than the
 * room.", "… longer …", or both. A piece that fits the room's box but not its shape (an L, an
 * alcove): "It doesn't fit the room's shape as it is."
 */
export function tooBigText(t: TooBig, unitSystem: UnitSystem): string {
  const zero = feetToDisplay(0, unitSystem);
  const amount = (feet: number) => {
    const shown = feetToDisplay(feet, unitSystem);
    return shown === zero ? 'a little' : shown;
  };
  const wider = t.wider > GEOMETRY_EPSILON;
  const longer = t.longer > GEOMETRY_EPSILON;
  if (wider && longer) {
    return `It is ${amount(t.wider)} wider and ${amount(t.longer)} longer than the room.`;
  }
  if (wider) return `It is ${amount(t.wider)} wider than the room.`;
  if (longer) return `It is ${amount(t.longer)} longer than the room.`;
  return "It doesn't fit the room's shape as it is.";
}

/**
 * The piece "Move the other one" moves: of the pieces this one overlaps, the one it overlaps most
 * that is not locked. Null when there is none. Rugs overlap nothing (core/check.ts): a rug under
 * the two is never the one moved.
 */
export function otherToMove(plan: Pick<Plan, 'items'>, id: Id): Item | null {
  const pieces = piecesOnLayer(plan, false);
  const own = pieces.find((p) => p.item.id === id);
  if (!own) return null;
  let best: Item | null = null;
  let deepest = 0;
  for (const { item, parts } of pieces) {
    if (item.id === id || item.locked) continue;
    const depth = partsOverlap(own.parts, parts);
    if (depth > deepest) {
      deepest = depth;
      best = item;
    }
  }
  return best;
}

/** Analytics (`warning_fixed`): which option was taken. */
export type FixOption = 'move' | 'rotate' | 'resize' | 'this' | 'other';

const OPTIONS: Record<WarningFix, FixOption> = {
  inside: 'move',
  rotate: 'rotate',
  resize: 'resize',
  clear: 'this',
  other: 'other',
};

/** Analytics (`warning_fixed`): how it ended. */
export type FixOutcome =
  'fixed' | 'still_flagged' | 'no_spot' | 'too_big' | 'locked' | 'size_field';

/**
 * The `warning_fixed` properties: `fix` as it always was (`inside` or `clear`: which warning was
 * fixed), the option taken, whether anything happened (`ok`) and how it ended.
 */
export const fixEvent = (fix: WarningFix, outcome: FixOutcome) => ({
  fix: fix === 'inside' || fix === 'rotate' || fix === 'resize' ? 'inside' : 'clear',
  option: OPTIONS[fix],
  ok: outcome === 'fixed' || outcome === 'still_flagged' || outcome === 'size_field',
  outcome,
});

interface FixFailed {
  kind: 'failed';
  /** Why nothing moved, said by the warning. */
  failed: string;
}
interface FixMoved {
  kind: 'moved';
  /** The plan after the fix (one undo step). */
  plan: Plan;
  /** The piece that moved: this one, or the other one. */
  moved: Item;
  /** What it did: "moved inside the room", "turned 90° to fit the room", "moved out of the way" */
  done: string;
}
interface FixResize {
  kind: 'resize';
  /** "Change its size": the size field to open. */
  field: 'width' | 'depth';
}
export type FixResult = (FixFailed | FixMoved | FixResize) & { event: ReturnType<typeof fixEvent> };

const LOCKED = 'It is locked: unlock it in its card to move it.';
const TOO_BIG = "It can't go further in: it is bigger than the room.";
const NO_SPOT = 'No clear spot nearby: make some room, or move it by hand.';

/**
 * Run the fix `fix` on the warning of piece `id` (null if there is no such placed piece). A fix
 * that cannot work changes nothing and says why; "Move the other one" works on a locked piece
 * (it moves the other one), every other fix does not.
 */
export function warningFix(plan: Plan, id: Id, fix: WarningFix): FixResult | null {
  const item = plan.items.find((i) => i.id === id);
  if (!item?.placement) return null;
  const failed = (outcome: FixOutcome, text: string): FixResult => ({
    kind: 'failed',
    failed: text,
    event: fixEvent(fix, outcome),
  });
  if (item.locked && fix !== 'other') return failed('locked', LOCKED);

  if (fix === 'inside' || fix === 'rotate' || fix === 'resize') {
    const fit = insideFit(plan, item);
    if (fix === 'resize') {
      return {
        kind: 'resize',
        field: fit?.fix === 'resize' ? fit.field : 'width',
        event: fixEvent(fix, 'size_field'),
      };
    }
    // "Move inside" on a piece that does not fit as it is would only push it against a wall.
    if (fix === 'inside' && fit?.fix !== 'inside') return failed('too_big', TOO_BIG);
    const next = fix === 'inside' ? movePieceInside(plan, id) : turnPieceInside(plan, id);
    if (next === plan) return failed('too_big', TOO_BIG);
    const fixed = !itemWarnings(next).get(id)?.outOfBounds;
    return {
      kind: 'moved',
      plan: next,
      moved: item,
      done: fix === 'inside' ? 'moved inside the room' : 'turned 90° to fit the room',
      event: fixEvent(fix, fixed ? 'fixed' : 'still_flagged'),
    };
  }

  const mover = fix === 'other' ? otherToMove(plan, id) : item;
  if (!mover) return failed('no_spot', NO_SPOT);
  const next = movePieceClear(plan, mover.id);
  if (!next) return failed('no_spot', NO_SPOT);
  const w = itemWarnings(next).get(id);
  const fixed =
    fix === 'other' ? !w?.collision : !(w?.collision || w?.blocksDoor || w?.blocksDoorway);
  return {
    kind: 'moved',
    plan: next,
    moved: mover,
    done: 'moved out of the way',
    event: fixEvent(fix, fixed ? 'fixed' : 'still_flagged'),
  };
}
