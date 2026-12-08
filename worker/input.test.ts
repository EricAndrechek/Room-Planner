import { describe, expect, it } from 'vitest';
import { loadPlan } from '../src/core/load';
import { lenientPlan, lenientUrl, planShape, urlShape } from './input';
import { checkPlan, createPlan, EXAMPLE_PLAN, readPlan, readPlanInput } from './tools';

const ORIGIN = 'https://room-planner.andrechek.com';

const outline = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 12 },
  { x: 0, y: 12 },
];
const plan = {
  version: 4,
  unit: 'ft',
  rooms: [{ id: 'room', outline }],
  items: [{ id: 'bed', label: 'Bed', width: 5, depth: 6.7, placement: { x: 5, y: 3.35 } }],
};

describe('the example plan in error replies', () => {
  it('loads strictly and checks out', () => {
    expect(loadPlan(JSON.parse(EXAMPLE_PLAN), 'strict').ok).toBe(true);
    expect((checkPlan({ plan: JSON.parse(EXAMPLE_PLAN) }).structured as { ok: boolean }).ok).toBe(
      true,
    );
  });
});

describe('common agent slips, taken leniently', () => {
  const reads = (raw: unknown) => {
    const r = readPlanInput(raw);
    expect(r.ok, !r.ok ? r.outcome.text : '').toBe(true);
    return r.ok ? r : (null as never);
  };

  it('a plan sent as a JSON string', () => {
    expect(reads(JSON.stringify(plan)).accepted).toEqual(['json_string']);
  });

  it('a plan wrapped in another "plan" key', () => {
    expect(reads({ plan }).accepted).toEqual(['nested_plan']);
  });

  it('a missing version, read as 4', () => {
    const { version: _, ...rest } = plan;
    expect(reads(rest).accepted).toEqual(['version_default']);
  });

  it('rooms, items and openings given as one object', () => {
    const r = reads({
      ...plan,
      rooms: {
        id: 'room',
        outline,
        openings: { id: 'd', kind: 'door', wall: 2, offset: 1, width: 3 },
      },
      items: plan.items[0],
    });
    expect(r.accepted).toEqual(['single_object']);
    expect(r.plan.rooms[0]!.openings).toHaveLength(1);
    expect(r.plan.items).toHaveLength(1);
  });

  it('numbers written as text', () => {
    const r = reads({
      ...plan,
      version: '4',
      rooms: [{ id: 'room', outline: outline.map((p) => ({ x: String(p.x), y: ` ${p.y} ` })) }],
      items: [
        {
          ...plan.items[0],
          width: '5',
          depth: '6.7',
          placement: { x: '5', y: '3.35', rotation: '90' },
        },
      ],
    });
    expect(r.accepted).toEqual(['number_strings']);
    expect(r.plan.items[0]!.placement!.rotation).toBe(90);
  });

  it('entries without ids, given ids clear of the ones used', () => {
    const r = reads({
      ...plan,
      rooms: [{ outline, openings: [{ kind: 'door', wall: 2, offset: 1, width: 3 }] }],
      items: [
        { id: 'item-1', label: 'Bed', width: 5, depth: 6.7 },
        { label: 'Desk', width: 4, depth: 2 },
      ],
    });
    expect(r.accepted).toEqual(['ids_filled']);
    expect(r.plan.rooms[0]!.id).toBe('room-1');
    expect(r.plan.rooms[0]!.openings[0]!.id).toBe('door-1');
    expect(r.plan.items.map((i) => i.id)).toEqual(['item-1', 'item-2']);
  });

  it('says what it accepted in the reply', async () => {
    const r = await createPlan({ plan: JSON.stringify(plan) }, ORIGIN);
    expect(r.text).toContain('Read leniently:\n- the plan was a JSON string; it was parsed.');
    expect(r.stats.accepted).toEqual(['json_string']);
  });

  it('leaves what is not clearly a slip to the strict reader', () => {
    expect(lenientPlan('not json').accepted).toEqual([]);
    expect(lenientPlan({ ...plan, items: [{ ...plan.items[0], width: '5 ft' }] }).accepted).toEqual(
      [],
    );
    // An id that is present but invalid stays an error.
    expect(readPlanInput({ ...plan, rooms: [{ id: 'a room!', outline }] }).ok).toBe(false);
    // An old-format document is migrated as written, not given a version.
    expect(lenientPlan({ roomDims: { width: 10, length: 12 } }).accepted).toEqual([]);
    expect(lenientPlan(plan)).toEqual({ value: plan, accepted: [] });
  });

  it('a link in Markdown, angle brackets or prose; without https://; under "link"', () => {
    const url = `${ORIGIN}/#s=abc`;
    expect(lenientUrl({ url })).toEqual({ url, accepted: [] });
    expect(lenientUrl({ url: `[Open Bedroom in Room Planner](${url})` })).toEqual({
      url,
      accepted: ['url_extracted'],
    });
    expect(lenientUrl({ url: `<${url}>` }).url).toBe(url);
    expect(lenientUrl({ url: `Here is my plan: ${url} thanks` }).url).toBe(url);
    expect(lenientUrl({ url: 'room-planner.andrechek.com/#s=abc' })).toEqual({
      url,
      accepted: ['url_scheme'],
    });
    expect(lenientUrl({ link: url })).toEqual({ url, accepted: ['url_alias'] });
    expect(lenientUrl({ url: 'hello' })).toEqual({ url: 'hello', accepted: [] });
  });
});

describe('error replies a model can act on in one retry', () => {
  it('names each failing field, what it expects and what it got, then an example', () => {
    const r = readPlanInput({
      version: 4,
      rooms: [{ id: 'room', outline: outline.slice(0, 2) }],
      items: [{ id: 'bed', label: 'Bed', width: 0, depth: 6 }],
    });
    const text = !r.ok ? r.outcome.text : '';
    expect(text).toContain('- plan.unit: expected one of "ft", "in", "m", "cm"; received nothing');
    expect(text).toContain(
      '- plan.rooms.0.outline: expected a list of 3 to 64; received a list of 2',
    );
    expect(text).toContain(
      '- plan.items.0.width: expected a number more than 0 and at most 10000; received 0',
    );
    expect(text).toContain(
      `A minimal valid plan (a 10 x 12 ft room with one bed): ${EXAMPLE_PLAN}`,
    );
    expect(!r.ok && r.outcome.stats.diag).toMatchObject({
      error_paths: ['plan.unit', 'plan.rooms.0.outline', 'plan.items.0.width'],
      error_codes: ['invalid_value', 'too_small'],
      // What was received at each path (analytics, failed calls only): a missing field says so.
      error_values: ['undefined', expect.stringMatching(/^\[\{"x":/), '0'],
    });
  });

  it('says what a plan is when the argument is not one', () => {
    const r = readPlanInput(42);
    expect(!r.ok && r.outcome.text).toMatch(/"plan" is number, and a plan is a JSON object/);
    const missing = readPlanInput(undefined);
    expect(!missing.ok && missing.outcome.text).toContain(EXAMPLE_PLAN);
  });

  it('says what a Room Planner link looks like, and how long a cut-off one was', async () => {
    const missing = await readPlan({}, ORIGIN);
    expect(missing.text).toContain(`A Room Planner link looks like ${ORIGIN}/#s=`);
    const bad = await readPlan({ url: 'my bedroom plan' }, ORIGIN);
    expect(bad.stats.errorKind).toBe('bad_url');
    expect(bad.text).toContain('15 characters received');
    const none = await readPlan({ url: `${ORIGIN}/help/` }, ORIGIN);
    expect(none.text).toContain('A Room Planner link looks like');
    const damaged = await readPlan({ url: `${ORIGIN}/#s=AAAA` }, ORIGIN);
    expect(damaged.text).toContain(
      'cut off when it was copied: the link received is 42 characters long',
    );
  });
});

describe('input shapes for analytics', () => {
  it('a plan: type, keys, version and counts, no values', () => {
    expect(planShape(undefined)).toEqual({ type: 'missing' });
    expect(planShape('{"version":4}')).toEqual({ type: 'string', length: 13 });
    expect(planShape({ rooms: { id: 'r' }, items: [], name: 'Secret' })).toEqual({
      type: 'object',
      keys: ['rooms', 'items', 'name'],
      has_version: false,
      has_unit: false,
      rooms: 'object',
      items: 0,
    });
  });

  it('a link: whether it parses, whose it is, its format and lengths', () => {
    const host = 'room-planner.andrechek.com';
    expect(urlShape({}, host)).toEqual({ keys: [], type: 'missing' });
    expect(urlShape({ url: 'https://example.com/x?config=abc' }, host)).toMatchObject({
      parses: true,
      host_kind: 'other',
      format: 'config',
      payload_length: 3,
    });
    expect(urlShape({ url: 'room-planner.andrechek.com/#s=abc' }, host)).toMatchObject({
      parses: false,
      has_scheme: false,
    });
  });
});
