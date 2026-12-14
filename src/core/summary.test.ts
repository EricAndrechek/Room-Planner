/**
 * A plan in counts and sizes (summary.ts): what analytics may know of a plan, and nothing else.
 */
import { describe, expect, it } from 'vitest';
import { blankPlan, starterPlan } from '../lib/plans';
import type { Plan } from './schema';
import { planSummary } from './summary';

const STARTING = [starterPlan(), blankPlan()];

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

describe('a plan summary', () => {
  it('counts the sample room and knows it is a starting plan', () => {
    expect(planSummary(starterPlan(), { starting: STARTING, projects: 3 })).toEqual({
      rooms: 1,
      doors: 1,
      windows: 1,
      pieces_placed: 6,
      pieces_set_aside: 0,
      rugs: 0,
      floor_sqft: 144,
      largest_room_width_ft: 12,
      largest_room_length_ft: 12,
      units: 'ft-in',
      is_default: true,
      name_length: [...starterPlan().name].length,
      projects: 3,
    });
    expect(planSummary(blankPlan(), { starting: STARTING }).is_default).toBe(true);
  });

  it('is no longer a starting plan once anything it draws changes, but names and units do not count', () => {
    const start = starterPlan();
    const moved: Plan = {
      ...start,
      items: start.items.map((i, n) =>
        n === 0 ? { ...i, placement: { ...i.placement!, x: i.placement!.x + 1 } } : i,
      ),
    };
    expect(planSummary(moved, { starting: STARTING }).is_default).toBe(false);
    const renamed: Plan = { ...start, name: 'Mine', settings: { unitSystem: 'm' } };
    expect(planSummary(renamed, { starting: STARTING })).toMatchObject({
      is_default: true,
      units: 'm',
    });
    // Without the starting plans it cannot tell.
    expect(planSummary(start).is_default).toBe(false);
    expect(planSummary(start)).not.toHaveProperty('projects');
  });

  it('adds up every room, finds the largest, and counts pieces set aside', () => {
    const plan: Plan = {
      version: 4,
      name: 'Flat',
      unit: 'ft',
      rooms: [
        {
          id: 'a',
          outline: rect(0, 0, 10.04, 8),
          openings: [
            {
              id: 'd',
              kind: 'door',
              wall: 0,
              offset: 1,
              width: 3,
              type: 'swing-in',
              hinge: 'start',
            },
          ],
        },
        { id: 'b', outline: rect(10.04, 0, 14.26, 12.33), openings: [] },
      ],
      items: [
        { id: 'x', label: 'Sofa', color: '#93c5fd', shape: 'rect', width: 7, depth: 3 },
        {
          id: 'y',
          label: 'Bed',
          color: '#93c5fd',
          shape: 'rect',
          width: 5,
          depth: 6,
          placement: { x: 15, y: 4, rotation: 0 },
        },
      ],
    };
    expect(planSummary(plan)).toMatchObject({
      rooms: 2,
      doors: 1,
      windows: 0,
      pieces_placed: 1,
      pieces_set_aside: 1,
      floor_sqft: Math.round(10.04 * 8 + 14.26 * 12.33),
      largest_room_width_ft: 14.3,
      largest_room_length_ft: 12.3,
    });
  });

  it('measures in feet whatever unit the plan is written in', () => {
    const plan: Plan = {
      version: 4,
      name: '',
      unit: 'in',
      rooms: [{ id: 'r', outline: rect(0, 0, 144, 120), openings: [] }],
      items: [],
    };
    expect(planSummary(plan)).toMatchObject({
      floor_sqft: 120,
      largest_room_width_ft: 12,
      largest_room_length_ft: 10,
    });
  });

  it("holds no name, label, colour or position: only the name's length", () => {
    const summary = planSummary({ ...starterPlan(), name: 'Secret 🛏' });
    expect(summary.name_length).toBe(8);
    const s = JSON.stringify(summary);
    for (const word of ['Secret', 'Bed', 'Desk', '#', 'item-']) expect(s).not.toContain(word);
  });
});
