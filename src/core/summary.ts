/**
 * What a plan looks like, in counts and sizes, for analytics: how many rooms, doors, windows,
 * pieces and rugs it has, its floor area and its largest room, its display units, whether it is
 * still the plan the planner starts with, and how long its name is. Never a name, a label, a colour
 * or a position. The privacy page says exactly this (src/pages/privacy.astro): change them
 * together. (Its "counts ... such as how many rooms and pieces a plan has" covers the rug count.)
 */
import { outlineArea, roomBounds } from './geometry/walls';
import type { Plan, Unit } from './schema';
import { compact } from './share/compact';
import type { UnitSystem } from './types';
import { FEET_PER_CM, FEET_PER_INCH, FEET_PER_METER } from './units';

export interface PlanSummary {
  rooms: number;
  doors: number;
  windows: number;
  /** Pieces on the plan (hidden ones included). */
  pieces_placed: number;
  /** Pieces set aside (no placement). */
  pieces_set_aside: number;
  /** How many of the pieces (placed or set aside) are rugs or mats. */
  rugs: number;
  /** Every room's floor area together, square feet, to the nearest 1. */
  floor_sqft: number;
  /** The largest room (by area): its bounding box, feet, to 0.1. */
  largest_room_width_ft: number;
  largest_room_length_ft: number;
  /** The display units (`settings.unitSystem`; feet and inches when it is not set). */
  units: UnitSystem;
  /** The plan draws the same as one of the plans the planner starts with (sample or blank). */
  is_default: boolean;
  /** The plan's name, in characters (never the name). */
  name_length: number;
  /** Plans saved on this device, when known. */
  projects?: number;
}

const FEET_PER_UNIT: Record<Unit, number> = {
  ft: 1,
  in: FEET_PER_INCH,
  m: FEET_PER_METER,
  cm: FEET_PER_CM,
};

const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * What a plan draws, for "is this the same plan?": the compact share form of its rooms and pieces
 * (name and units left out, lengths rounded as links round them, so a plan opened from a link
 * matches the plan the link was made from).
 */
export const planContent = (plan: Plan): string => JSON.stringify(compact(plan).slice(4));

/**
 * `plan` in counts and sizes. `starting` are the plans the planner starts with (the sample room
 * and the blank one, lib/plans.ts): `is_default` is whether `plan` still draws the same as one of
 * them. `projects` is passed through.
 */
export function planSummary(
  plan: Plan,
  { starting = [], projects }: { starting?: readonly Plan[]; projects?: number } = {},
): PlanSummary {
  const toFeet = FEET_PER_UNIT[plan.unit] ?? 1;
  let doors = 0;
  let windows = 0;
  let area = 0;
  let largest = { area: -1, width: 0, length: 0 };
  for (const room of plan.rooms) {
    for (const o of room.openings) {
      if (o.kind === 'door') doors++;
      else windows++;
    }
    const a = outlineArea(room) * toFeet * toFeet;
    area += a;
    if (a > largest.area) {
      const b = roomBounds(room);
      largest = {
        area: a,
        width: (b.right - b.left) * toFeet,
        length: (b.bottom - b.top) * toFeet,
      };
    }
  }
  const placed = plan.items.filter((i) => i.placement).length;
  const content = starting.length ? planContent(plan) : '';
  return {
    rooms: plan.rooms.length,
    doors,
    windows,
    pieces_placed: placed,
    pieces_set_aside: plan.items.length - placed,
    rugs: plan.items.filter((i) => i.rug === true).length,
    floor_sqft: Math.round(area),
    largest_room_width_ft: tenth(largest.width),
    largest_room_length_ft: tenth(largest.length),
    units: plan.settings?.unitSystem ?? 'ft-in',
    is_default: starting.some((p) => planContent(p) === content),
    name_length: [...plan.name].length,
    ...(projects !== undefined ? { projects } : {}),
  };
}
