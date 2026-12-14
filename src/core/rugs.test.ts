/**
 * Rugs and mats (`rug: true`) in the plan check, placement, the drawing and the plan summary: a
 * rug lies under the furniture, so "will this rug fit?" gets a straight answer. It is flagged only
 * for being outside the rooms.
 */
import { describe, expect, it } from 'vitest';
import { starterPlan, blankPlan } from '../lib/plans';
import { checkLayout, piecesOnLayer, type Issue } from './check';
import { RUG_TINT, blendOnWhite } from './colors';
import { drawOrder, isRug } from './geometry/shapes';
import { clearSpot, findOpeningSpot, furnitureSpotBox } from './placement';
import { planSvg } from './render/svg';
import type { Item, Plan } from './schema';
import { planSummary } from './summary';

const rug = (over: Partial<Item> = {}): Item => ({
  id: 'rug',
  label: 'Rug',
  color: '#fcd34d',
  shape: 'rect',
  width: 8,
  depth: 5,
  rug: true,
  placement: { x: 6, y: 4.5, rotation: 0 },
  ...over,
});

const add = (plan: Plan, ...items: Item[]): Plan => ({ ...plan, items: [...plan.items, ...items] });
const about = (issues: Issue[], id: string) => issues.filter((i) => i.ids.includes(id));
/** Everything but tight gaps (info). */
const problems = (plan: Plan) => checkLayout(plan).filter((i) => i.severity !== 'info');

describe('the check', () => {
  it('gives a rug under the bed (and its nightstands) no overlap', () => {
    const plan = add(starterPlan(), rug());
    expect(about(checkLayout(plan), 'rug')).toEqual([]);
    expect(checkLayout(plan)).toEqual(checkLayout(starterPlan()));
  });

  it('answers the phone check: an 84" x 60" rug in the middle of the sample room fits', () => {
    for (const rotation of [0, 90]) {
      const plan = add(
        starterPlan(),
        rug({ width: 7, depth: 5, placement: { x: 6, y: 6, rotation } }),
      );
      expect(problems(plan)).toEqual(problems(starterPlan()));
      expect(about(checkLayout(plan), 'rug')).toEqual([]);
    }
  });

  it("gives a rug in a door's swing and doorway no warning (a piece there gets one)", () => {
    // The door is 3' wide on the bottom wall, 6' to 9' from the left, swinging in.
    const at = { x: 7.5, y: 10.5, rotation: 0 };
    const mat = rug({ id: 'mat', label: 'Door mat', width: 3, depth: 3, placement: at });
    expect(about(checkLayout(add(starterPlan(), mat)), 'mat')).toEqual([]);
    const box = { ...mat, id: 'box', label: 'Box', rug: undefined };
    expect(about(checkLayout(add(starterPlan(), box)), 'box').map((i) => i.code)).toContain(
      'door_blocked',
    );
  });

  it('flags a rug outside the room, and only that', () => {
    const big = rug({ width: 14, depth: 10, placement: { x: 6, y: 6, rotation: 0 } });
    const issues = about(checkLayout(add(starterPlan(), big)), 'rug');
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['item_outside_room', 'error']]);
    expect(issues[0]!.message).toBe('Rug is outside the room.');
    const off = rug({ placement: { x: 10, y: 4.5, rotation: 0 } });
    expect(about(checkLayout(add(starterPlan(), off)), 'rug').map((i) => i.code)).toEqual([
      'item_outside_room',
    ]);
  });

  it('lets rugs overlap each other, and still flags furniture that overlaps on a rug', () => {
    const runner = rug({
      id: 'runner',
      width: 2.5,
      depth: 8,
      placement: { x: 6, y: 6, rotation: 0 },
    });
    const chair = {
      ...starterPlan().items[5]!,
      id: 'chair-2',
      placement: { x: 6, y: 5, rotation: 0 },
    };
    const issues = checkLayout(add(starterPlan(), rug(), runner, chair));
    expect(about(issues, 'rug')).toEqual([]);
    expect(about(issues, 'runner')).toEqual([]);
    expect(about(issues, 'chair-2').map((i) => i.code)).toEqual(['item_overlap']);
    expect(about(issues, 'chair-2')[0]!.ids).toEqual(['item-1', 'chair-2']);
  });

  it('reports no tight gap for a rug (a piece the same size gets them)', () => {
    const near = rug({ width: 10, depth: 4, placement: { x: 6, y: 6, rotation: 0 } });
    expect(about(checkLayout(add(blankPlan(), near)), 'rug')).toEqual([]);
    const table = { ...near, rug: undefined };
    expect(about(checkLayout(add(blankPlan(), table)), 'rug').map((i) => i.code)).toEqual([
      'tight_clearance',
      'tight_clearance',
    ]);
  });

  it('splits the pieces into their layers', () => {
    const plan = add(starterPlan(), rug());
    expect(piecesOnLayer(plan, true).map((p) => p.item.id)).toEqual(['rug']);
    expect(piecesOnLayer(plan, false)).toHaveLength(6);
  });
});

describe('placing', () => {
  it('puts new furniture where it would go without the rug: it stands on rugs', () => {
    const size = { width: 3, height: 2 };
    expect(furnitureSpotBox(add(blankPlan(), rug()), blankPlan().rooms[0]!, size)).toEqual(
      furnitureSpotBox(blankPlan(), blankPlan().rooms[0]!, size),
    );
  });

  it('puts a new rug in the middle over the furniture and a door swing, beside another rug', () => {
    const room = starterPlan().rooms[0]!;
    // The sample room's furniture and door swing do not move a rug off the middle.
    expect(furnitureSpotBox(starterPlan(), room, { width: 8, height: 5, rug: true })).toEqual({
      x: 2,
      y: 3.5,
    });
    // Another rug there (2' to 10' across, 3.5' to 8.5' down) does.
    const plan = add(starterPlan(), rug({ placement: { x: 6, y: 6, rotation: 0 } }));
    const at = furnitureSpotBox(plan, room, { width: 5, height: 3, rug: true });
    expect(at.y + 3 <= 3.5 + 1e-9 || at.y >= 8.5 - 1e-9).toBe(true);
  });

  it('keeps a new door clear of the furniture only', () => {
    const room = starterPlan().rooms[0]!;
    const preferred = { wall: 2, offset: 3 };
    const swing = { swing: { type: 'swing-in' as const } };
    const mat = rug({ width: 12, depth: 4, placement: { x: 6, y: 10, rotation: 0 } });
    expect(findOpeningSpot(add(blankPlan(), mat), room, 3, preferred, swing)).toEqual(
      findOpeningSpot(blankPlan(), room, 3, preferred, swing),
    );
  });

  it('moves a piece out of the way of furniture, not of the rug under it', () => {
    const plan = starterPlan();
    const chair = { ...plan.items[5]!, placement: { x: 6, y: 6, rotation: 0 } };
    const moved = { ...plan, items: plan.items.map((i) => (i.id === chair.id ? chair : i)) };
    const room = plan.rooms[0]!;
    expect(
      clearSpot(
        add(moved, rug({ width: 10, depth: 9, placement: { x: 6, y: 6, rotation: 0 } })),
        chair,
        room,
      ),
    ).toEqual(clearSpot(moved, chair, room));
  });
});

describe('drawing', () => {
  it('draws rugs first, under the furniture, tinted and with a dashed band', () => {
    const plan = add(starterPlan(), rug());
    expect(drawOrder(plan.items).map((i) => i.id)).toEqual([
      'rug',
      ...starterPlan().items.map((i) => i.id),
    ]);
    expect(drawOrder(starterPlan().items)).toEqual(starterPlan().items);
    const svg = planSvg({ plan, date: new Date('2026-01-01'), locale: 'en-US' });
    const groups = [
      ...svg.matchAll(/<g data-role="item" data-label="([^"]*)"( data-rug="true")?>/g),
    ];
    expect(groups.map((g) => [g[1], !!g[2]])).toEqual([
      ['Rug', true],
      ['Bed', false],
      ['Nightstand', false],
      ['Nightstand', false],
      ['Dresser', false],
      ['Desk', false],
      ['Chair', false],
    ]);
    const rugGroup = svg.slice(svg.indexOf('data-rug="true"'), svg.indexOf('data-label="Bed"'));
    // #fcd34d tinted, its preset border, and the band.
    expect(rugGroup).toContain(`fill="${blendOnWhite('#fcd34d', RUG_TINT)}"`);
    expect(rugGroup).toContain('stroke="#f59e0b"');
    expect(rugGroup).toContain('stroke-dasharray="3 2"');
  });

  it('draws a round and an L-shaped rug with a band of their own shape', () => {
    const plan = add(
      blankPlan(),
      rug({
        id: 'round',
        shape: 'ellipse',
        width: 6,
        depth: 6,
        placement: { x: 3.5, y: 3.5, rotation: 0 },
      }),
      rug({
        id: 'l',
        shape: 'l',
        width: 6,
        depth: 5,
        cut: { corner: 'tr', width: 3, depth: 2 },
        placement: { x: 8, y: 8, rotation: 30 },
      }),
    );
    const svg = planSvg({ plan, date: new Date('2026-01-01'), locale: 'en-US' });
    const bands = [...svg.matchAll(/<path d="([^"]*)"[^>]*stroke-dasharray="3 2"/g)].map(
      (m) => m[1]!,
    );
    expect(bands).toHaveLength(2);
    expect(bands[0]!.match(/C/g)).toHaveLength(4);
    expect(bands[1]!.match(/[ML]/g)).toHaveLength(6);
  });
});

describe('the plan summary', () => {
  it('counts rugs, placed or set aside, and nothing else about them', () => {
    const plan = add(starterPlan(), rug(), rug({ id: 'spare', placement: undefined }));
    const s = planSummary(plan);
    expect(s).toMatchObject({ rugs: 2, pieces_placed: 7, pieces_set_aside: 1 });
    expect(planSummary(starterPlan()).rugs).toBe(0);
    expect(isRug(plan.items[6]!)).toBe(true);
  });
});
