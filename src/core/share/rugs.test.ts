/**
 * Rugs in links (docs/design/plan-format.md, section 3, "A rug is a flag"): a plan without a rug
 * keeps every link it had, byte for byte; a rug costs one flag bit in `#s=`/`#j=` and `:rug` in
 * `#p=`, and survives every way a plan travels (links, the JSON export, both loaders).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import baseline from '../__fixtures__/links-before-rugs.json';
import { loadPlan } from '../load';
import type { Item, Plan } from '../schema';
import { linkBaseline } from '../testing/linkBaseline';
import { fromFeet, toFeet } from '../units';
import { blankPlan, starterPlan } from '../../lib/plans';
import { compact, expand } from './compact';
import { buildPlanUrl, readPlanLink } from './plan';
import { parseReadable, readReadableLink, toReadable, toReadableLink } from './readable';

const BASE = 'https://room-planner.andrechek.com/';

/** A 5' x 8' rug under the starter room's bed (the bed is 5' x 6.5' at 6, 3.25). */
const RUG: Item = {
  id: 'item-7',
  label: 'Rug',
  color: '#fcd34d',
  shape: 'rect',
  width: 8,
  depth: 5,
  rug: true,
  placement: { x: 6, y: 4.5, rotation: 0 },
};

const withRug = (plan: Plan = starterPlan(), rug: Item = RUG): Plan => ({
  ...plan,
  items: [...plan.items, rug],
});

const load = (data: unknown, mode: 'strict' | 'lenient' = 'strict'): Plan => {
  const r = loadPlan(data, mode);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.plan;
};
const strict = (data: unknown) => load(data);
/** How every link is read: ids and the rest are filled in. */
const lenient = (data: unknown) => load(data, 'lenient');

describe('a plan without a rug', () => {
  it('writes every link and JSON export it wrote before rugs, byte for byte', async () => {
    const now = await linkBaseline();
    expect(Object.keys(now)).toEqual(Object.keys(baseline.cases));
    for (const [name, digests] of Object.entries(baseline.cases)) {
      expect(now[name], name).toEqual(digests);
    }
  });

  it('never sets the rug bit or writes `rug` (any plan, property-tested)', () => {
    const piece = fc.record({
      label: fc.string({ maxLength: 12 }),
      width: fc.double({ min: 0.5, max: 20, noNaN: true }),
      depth: fc.double({ min: 0.5, max: 20, noNaN: true }),
      shape: fc.constantFrom('rect' as const, 'ellipse' as const),
      locked: fc.option(fc.boolean(), { nil: undefined }),
      hidden: fc.option(fc.boolean(), { nil: undefined }),
      x: fc.double({ min: 0, max: 12, noNaN: true }),
      y: fc.double({ min: 0, max: 12, noNaN: true }),
    });
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 8 }), (pieces) => {
        const plan: Plan = {
          ...blankPlan(),
          items: pieces.map((p, i) => ({
            id: `item-${i + 1}`,
            label: p.label,
            color: '#93c5fd',
            shape: p.shape,
            width: p.width,
            depth: p.depth,
            ...(p.locked && { locked: true }),
            ...(p.hidden && { hidden: true }),
            placement: { x: p.x, y: p.y, rotation: 0 },
          })),
        };
        const items = compact(plan)[5] as unknown[][] | undefined;
        for (const t of items ?? []) expect(((t[7] as number) ?? 0) & 4).toBe(0);
        expect(toReadable(plan)).not.toMatch(/:rug\b/);
      }),
    );
  });
});

describe('a rug in the compact form', () => {
  it('is flag bit 4, with locked (1) and hidden (2), and reads back', () => {
    const plan = withRug(starterPlan(), { ...RUG, locked: true });
    const c = compact(plan) as unknown[][][];
    // Nothing else changes: the starter's pieces are as they were.
    expect(c[5]!.slice(0, 6)).toEqual((compact(starterPlan()) as unknown[][][])[5]);
    expect(c[5]![6]).toEqual(['Rug', 8, 5, 2, [6, 4.5], 0, 0, 5]);
    expect((expand(c).items as Item[])[6]).toMatchObject({ rug: true, locked: true });
    expect(compact(withRug(starterPlan(), { ...RUG, hidden: true }))[5]).toContainEqual([
      'Rug',
      8,
      5,
      2,
      [6, 4.5],
      0,
      0,
      6,
    ]);
    // A round rug: its shape is its own field.
    const round = compact(withRug(starterPlan(), { ...RUG, shape: 'ellipse' })) as unknown[][][];
    expect(round[5]![6]).toEqual(['Rug', 8, 5, 2, [6, 4.5], 2, 0, 4]);
  });

  it('costs a few characters in the link', async () => {
    const plain = await buildPlanUrl(BASE, withRug(starterPlan(), { ...RUG, rug: undefined }));
    const rug = await buildPlanUrl(BASE, withRug());
    expect(rug.length - plain.length).toBeLessThanOrEqual(8);
  });

  it('round-trips through #s= and #j= links', async () => {
    const plan = withRug();
    for (const compress of [true, false]) {
      const url = await buildPlanUrl(BASE, plan, { compress });
      expect(url).toContain(compress ? '#s=' : '#j=');
      const back = await readPlanLink(url);
      if (!back.ok) throw new Error(JSON.stringify(back));
      expect(back.plan.items.at(-1)).toEqual(RUG);
      expect(back.plan.items.filter((i) => i.rug)).toHaveLength(1);
    }
  });
});

describe('a rug in a readable link', () => {
  it('is the item option `rug` (or `mat`), and `rug:` reads as an item that is a rug', () => {
    const r = parseReadable(
      'ft;room:Bedroom:12x12;item:Bed:5x6.5@6,3.25;item:Rug:8x5@6,4.5:rug;item:Bath_mat:2x3@1,1:MAT:round;rug:Runner:2.5x8@10,6',
    );
    if (r.status !== 'ok') throw new Error(r.status);
    expect(r.notes).toEqual([]);
    const items = lenient(r.data).items;
    expect(items.map((i) => [i.label, !!i.rug, i.shape])).toEqual([
      ['Bed', false, 'rect'],
      ['Rug', true, 'rect'],
      ['Bath mat', true, 'ellipse'],
      ['Runner', true, 'rect'],
    ]);
  });

  it('is written for a rug only, and reads back', () => {
    const plan = withRug();
    const text = toReadable(plan);
    expect(text).toContain('item:Rug:8x5@6,4.5:rug:color-fcd34d');
    expect(text.match(/:rug/g)).toHaveLength(1);
    const back = readReadableLink(toReadableLink(plan, BASE));
    if (back.status !== 'ok') throw new Error(back.status);
    expect(lenient(back.data).items.at(-1)).toMatchObject({ label: 'Rug', rug: true });
  });
});

describe('a rug in a plan document', () => {
  it('loads strictly, and survives the JSON export in every unit', () => {
    const plan = withRug();
    for (const unit of ['ft', 'in', 'm', 'cm'] as const) {
      const json = JSON.parse(JSON.stringify(fromFeet(plan, unit)));
      expect(json.items.at(-1).rug).toBe(true);
      const back = toFeet(strict(json));
      expect(back.items.at(-1)).toMatchObject({ rug: true, label: 'Rug' });
    }
  });

  it('rejects a rug that is not true or false strictly, and drops it leniently with a note', () => {
    const doc = { ...withRug(), items: [{ ...RUG, rug: 'yes' }] };
    const s = loadPlan(doc, 'strict');
    expect(s.ok).toBe(false);
    if (!s.ok && s.reason === 'invalid') expect(s.issues[0]!.path).toEqual(['items', 0, 'rug']);
    const l = loadPlan(doc, 'lenient');
    if (!l.ok) throw new Error('lenient');
    expect(l.plan.items[0]).not.toHaveProperty('rug');
    expect(l.repairs.join('\n')).toContain('removed "rug" (not true or false)');
  });
});
