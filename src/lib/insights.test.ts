/**
 * What the planner's analytics say about plans and links (insights.ts): the plan in counts and
 * sizes, whether a link opened here was made here, when a `plan_snapshot` is sent, and none of it
 * ever throwing.
 */
import { describe, expect, it } from 'vitest';
import {
  CREATED_LINKS_KEY,
  MAX_CREATED_LINKS,
  LAST_VISIT_KEY,
  MAX_SNAPSHOTS,
  SNAPSHOTS_KEY,
  claimSnapshot,
  contentHash,
  isOwnLink,
  linkProps,
  planProps,
  rememberCreatedLink,
  safeLinkFacts,
  visitProps,
  warningCounts,
} from './insights';
import type { Plan } from '../types';
import { blankPlan, starterPlan } from './plans';
import { createMemoryStorage } from './storage';

describe('plan props', () => {
  it('are the plan in counts and sizes, with the starting plans known', () => {
    expect(planProps(starterPlan(), { projects: 2 })).toMatchObject({
      rooms: 1,
      pieces_placed: 6,
      is_default: true,
      projects: 2,
    });
    expect(planProps(blankPlan()).is_default).toBe(true);
    // The display units the editor shows, when they are not in the plan yet.
    expect(planProps(starterPlan(), { unitSystem: 'cm' }).units).toBe('cm');
  });

  it('name a link by id, form and lengths, and its plan by lengths and version only', async () => {
    const href = 'https://room-planner.andrechek.com/#s=QUJD';
    expect(await linkProps(href)).toEqual({
      link_id: expect.stringMatching(/^[0-9a-f]{12}$/),
      link_kind: 's',
      link_length: href.length,
      payload_length: 4,
    });
    expect(await linkProps('https://room-planner.andrechek.com/')).toEqual({});
    const plan = { ...starterPlan(), name: 'Secret den' };
    const props = await linkProps(href, plan);
    expect(props).toMatchObject({ plan_version: 4, name_length: 10 });
    expect(props.plan_json_length).toBeGreaterThan(100);
    expect(JSON.stringify(props)).not.toContain('Secret');
    // Without a plan read from it, a link says nothing about one.
    expect(await linkProps('https://room-planner.andrechek.com/', plan)).toEqual({});
  });
});

describe('links made on this device', () => {
  it('are remembered by id, newest 50, so an open can say it was made here', () => {
    const storage = createMemoryStorage();
    expect(isOwnLink('aaa', storage)).toBe(false);
    rememberCreatedLink('aaa', storage);
    rememberCreatedLink('aaa', storage);
    expect(isOwnLink('aaa', storage)).toBe(true);
    expect(JSON.parse(storage.getItem(CREATED_LINKS_KEY)!)).toEqual(['aaa']);
    for (let i = 0; i < MAX_CREATED_LINKS; i++) rememberCreatedLink(`id${i}`, storage);
    expect(isOwnLink('aaa', storage)).toBe(false);
    expect(isOwnLink(`id${MAX_CREATED_LINKS - 1}`, storage)).toBe(true);
    expect(JSON.parse(storage.getItem(CREATED_LINKS_KEY)!)).toHaveLength(MAX_CREATED_LINKS);
  });

  it('survive unreadable storage', () => {
    const storage = createMemoryStorage();
    storage.setItem(CREATED_LINKS_KEY, 'not json');
    expect(isOwnLink('aaa', storage)).toBe(false);
    rememberCreatedLink('aaa', storage);
    expect(isOwnLink('aaa', storage)).toBe(true);
  });
});

describe('plan_snapshot', () => {
  it('is sent each time a plan is left changed since its last one, so the last is the latest', () => {
    const storage = createMemoryStorage();
    const opened = contentHash('opened');
    // Left as it was opened: nothing to send.
    expect(claimSnapshot('s1', 'a', opened, storage, { base: opened })).toBe(false);
    expect(claimSnapshot('s1', 'a', contentHash('v1'), storage, { base: opened })).toBe(true);
    // Hidden again with nothing changed since: not again.
    expect(claimSnapshot('s1', 'a', contentHash('v1'), storage, { base: opened })).toBe(false);
    // Changed again (even back to how it was opened): the latest state is sent.
    expect(claimSnapshot('s1', 'a', contentHash('v2'), storage, { base: opened })).toBe(true);
    expect(claimSnapshot('s1', 'a', opened, storage, { base: opened })).toBe(true);
    expect(claimSnapshot('s1', 'b', contentHash('v1'), storage)).toBe(true);
    expect(JSON.parse(storage.getItem(SNAPSHOTS_KEY)!)).toEqual({
      s: 's1',
      n: 4,
      p: { a: opened, b: contentHash('v1') },
    });
  });

  it('is sent at most 5 times per analytics session; a new session starts again', () => {
    const storage = createMemoryStorage();
    const sent = Array.from({ length: 8 }, (_, i) =>
      claimSnapshot('s1', 'a', contentHash(`v${i}`), storage),
    );
    expect(sent.filter(Boolean)).toHaveLength(MAX_SNAPSHOTS);
    expect(MAX_SNAPSHOTS).toBe(5);
    expect(claimSnapshot('s2', 'a', contentHash('v7'), storage)).toBe(true);
    expect(JSON.parse(storage.getItem(SNAPSHOTS_KEY)!)).toMatchObject({ s: 's2', n: 1 });
  });

  it('tells plans apart by a short hash of their content', () => {
    expect(contentHash('{"rooms":[]}')).toBe(contentHash('{"rooms":[]}'));
    expect(contentHash('{"rooms":[]}')).not.toBe(contentHash('{"rooms":[1]}'));
    expect(contentHash('x'.repeat(100_000))).toMatch(/^[0-9a-z]{1,7}$/);
  });
});

describe('analytics never breaks the app', () => {
  it('a plan that cannot be summed up gives no properties, not an error', async () => {
    const broken = { ...starterPlan(), rooms: null } as unknown as Plan;
    expect(planProps(broken)).toEqual({});
    expect(safeLinkFacts(broken)).toEqual({});
    const link = await linkProps('https://room-planner.andrechek.com/#p=ft;room:Den:10x9', broken);
    expect(link).toMatchObject({ link_kind: 'p' });
    expect(link).not.toHaveProperty('plan_json_length');
  });
});

describe('screen state', () => {
  it('counts warning badges by kind, as the badges show them', () => {
    const none = { outOfBounds: false, collision: false };
    const warnings = new Map([
      ['a', { ...none, outOfBounds: true, collision: true }],
      ['b', { ...none, collision: true }],
      // In a door's swing and its doorway: one door warning, as its badge says.
      ['c', { ...none, blocksDoor: true, blocksDoorway: true, doorIds: ['d'] }],
      ['d', { ...none, blocksDoor: false, blocksDoorway: true, doorIds: ['d'] }],
      ['e', none],
    ]);
    expect(warningCounts(warnings)).toEqual({
      warnings_open: 4,
      warnings_outside: 1,
      warnings_overlap: 2,
      warnings_door: 1,
      warnings_doorway: 1,
    });
    expect(warningCounts(new Map()).warnings_open).toBe(0);
  });

  it('knows a first visit and the days since the last one, by calendar day', () => {
    const storage = createMemoryStorage();
    const day = (iso: string) => new Date(iso);
    expect(visitProps(storage, { firstVisit: true, now: day('2026-12-01T09:00') })).toEqual({
      first_visit: true,
      days_since_last_visit: null,
    });
    // Later the same day: not a first visit any more, whatever the plan store says.
    expect(visitProps(storage, { firstVisit: true, now: day('2026-12-01T23:30') })).toEqual({
      first_visit: false,
      days_since_last_visit: 0,
    });
    expect(visitProps(storage, { firstVisit: false, now: day('2026-12-04T00:10') })).toEqual({
      first_visit: false,
      days_since_last_visit: 3,
    });
    // Only a day number is kept.
    expect(storage.getItem(LAST_VISIT_KEY)).toMatch(/^\d+$/);
    // Plans stored before this was recorded: not a first visit, no last day known.
    const before = createMemoryStorage();
    expect(visitProps(before, { firstVisit: false })).toEqual({
      first_visit: false,
      days_since_last_visit: null,
    });
    // Unreadable value: as if never recorded.
    const odd = createMemoryStorage({ [LAST_VISIT_KEY]: 'yesterday' });
    expect(visitProps(odd, { firstVisit: false }).days_since_last_visit).toBeNull();
  });
});
