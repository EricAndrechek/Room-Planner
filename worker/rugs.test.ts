/**
 * Rugs through the MCP tools and the REST API: an agent marks a rug with `"rug": true` (or `:rug`
 * in a readable link); the check flags it only outside the rooms, and the rug comes back in the
 * plan, the link and the link read back.
 */
import { describe, expect, it } from 'vitest';
import { readPlanLink } from '../src/core/share/plan';
import worker from './index';
import type { Env } from './http';
import { checkPlan, createPlan, readPlan, unknownFields } from './tools';

const ORIGIN = 'https://room-planner.andrechek.com';

/** A 12 x 11 ft bedroom in inches: a queen bed on a 5 x 8 ft rug, a door mat in the door's swing. */
const BEDROOM = {
  version: 4,
  name: 'Bedroom',
  unit: 'in',
  rooms: [
    {
      id: 'bedroom',
      outline: [
        { x: 0, y: 0 },
        { x: 144, y: 0 },
        { x: 144, y: 132 },
        { x: 0, y: 132 },
      ],
      openings: [{ id: 'door', kind: 'door', wall: 2, offset: 12, width: 36 }],
    },
  ],
  items: [
    { id: 'bed', label: 'Queen bed', width: 60, depth: 80, placement: { x: 72, y: 40 } },
    { id: 'rug', label: 'Rug', width: 96, depth: 60, rug: true, placement: { x: 72, y: 60 } },
    {
      id: 'mat',
      label: 'Door mat',
      width: 30,
      depth: 20,
      rug: true,
      placement: { x: 114, y: 120 },
    },
  ],
};

describe('MCP tools', () => {
  it('check a rug under a bed and a mat in a door swing without an issue', () => {
    expect(unknownFields(BEDROOM)).toEqual([]);
    const r = checkPlan({ plan: BEDROOM });
    const s = r.structured as { ok: boolean; issues: { ids: string[] }[]; summary: string };
    expect(s.issues.filter((i) => i.ids.includes('rug') || i.ids.includes('mat'))).toEqual([]);
    expect(s.ok).toBe(true);
    expect(s.summary).toContain('3 pieces placed (2 rugs, under the furniture).');
    // The same mat as a piece of furniture blocks the door.
    const box = structuredClone(BEDROOM);
    delete (box.items[2] as { rug?: boolean }).rug;
    const blocked = checkPlan({ plan: box }).structured as { issues: { code: string }[] };
    expect(blocked.issues.map((i) => i.code)).toContain('door_blocked');
  });

  it('flag a rug bigger than the room as outside it', () => {
    const big = structuredClone(BEDROOM);
    big.items[1] = { ...big.items[1]!, width: 156, depth: 120 };
    const issues = (
      checkPlan({ plan: big }).structured as { issues: { code: string; ids: string[] }[] }
    ).issues;
    expect(issues.filter((i) => i.ids.includes('rug')).map((i) => i.code)).toEqual([
      'item_outside_room',
    ]);
  });

  it('keep the rug through create_plan, its link and read_plan', async () => {
    const made = await createPlan({ plan: BEDROOM }, ORIGIN);
    const s = made.structured as { plan: typeof BEDROOM; url: string };
    expect(s.plan.items.map((i) => [i.id, i.rug ?? false])).toEqual([
      ['bed', false],
      ['rug', true],
      ['mat', true],
    ]);
    const linked = await readPlanLink(s.url);
    if (!linked.ok) throw new Error('link');
    expect(linked.plan.items.filter((i) => i.rug).map((i) => i.id)).toEqual(['rug', 'mat']);
    const read = await readPlan({ url: s.url }, ORIGIN);
    const back = (read.structured as { plan: typeof BEDROOM }).plan;
    expect(back.items.find((i) => i.id === 'rug')).toMatchObject({ rug: true });
  });

  it('read a rug from a readable link', async () => {
    const url = `${ORIGIN}/#p=ft;room:Bedroom:12x11;door:bottom:8:3;item:Queen_bed:5x6.7@6,3.35;item:Rug:8x5@6,5:rug`;
    const read = await readPlan({ url }, ORIGIN);
    const s = read.structured as { plan: typeof BEDROOM; issues: unknown[]; notes?: string[] };
    expect(s.notes).toBeUndefined();
    expect(s.plan.items.at(-1)).toMatchObject({ label: 'Rug', rug: true });
    expect(s.issues).toEqual([]);
  });
});

describe('the REST API', () => {
  const env: Env = {
    ASSETS: { fetch: async () => new Response('asset', { status: 404 }) } as unknown as Fetcher,
    MCP_LIMIT: { limit: async () => ({ success: true }) } as RateLimit,
  };
  let ip = 0;
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(
      new Request(`${ORIGIN}${path}`, {
        ...init,
        headers: { 'cf-connecting-ip': `198.51.100.${++ip % 250}`, ...(init.headers ?? {}) },
      }),
      env,
      undefined as unknown as ExecutionContext,
    );
  const post = (path: string, body: unknown) =>
    call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('checks, links and reads back a plan with rugs', async () => {
    const checked = (await (await post('/api/plan/check', BEDROOM)).json()) as { ok: boolean };
    expect(checked.ok).toBe(true);
    const linked = (await (await post('/api/plan/link', BEDROOM)).json()) as {
      plan: typeof BEDROOM;
      url: string;
    };
    expect(linked.plan.items.filter((i) => i.rug).map((i) => i.id)).toEqual(['rug', 'mat']);
    const read = await call(`/api/plan?url=${encodeURIComponent(linked.url)}`);
    expect(read.status).toBe(200);
    const back = (await read.json()) as { plan: typeof BEDROOM };
    expect(back.plan.items.filter((i) => i.rug).map((i) => i.id)).toEqual(['rug', 'mat']);
  });
});
