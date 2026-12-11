/**
 * A plan link's id (linkId.ts): the same link gives the same id wherever it is computed (the
 * Share dialog, the Worker, the page that opens it), every link form has one, and nothing of the
 * link is in it.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readPlanInput } from '../../../worker/tools';
import { planLink } from '../../../worker/link';
import { starterPlan } from '../../lib/plans';
import { buildPlanUrl } from './plan';
import { compact } from './compact';
import { LINK_ID_LENGTH, linkId, linkPayload, linkRef, planLinkFacts } from './linkId';

const SITE = 'https://room-planner.andrechek.com/';
const sha12 = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

describe('a plan link id', () => {
  it('is the first 12 hex digits of the SHA-256 of the text that holds the plan', async () => {
    expect(await linkId('abc')).toBe(sha12('abc'));
    expect(LINK_ID_LENGTH).toBe(12);
    const ref = await linkRef(`${SITE}#s=AbC-_123`);
    expect(ref).toEqual({
      link_id: sha12('AbC-_123'),
      link_kind: 's',
      link_length: `${SITE}#s=AbC-_123`.length,
      payload_length: 8,
    });
  });

  it('is the same from the Share dialog, from the Worker and from the page that opens it', async () => {
    // The Share dialog makes a link and names it; the page it opens names location.href.
    const app = await buildPlanUrl(SITE, starterPlan(), { compress: true });
    const opened = new URL(app).href;
    expect((await linkRef(app))!.link_id).toBe((await linkRef(opened))!.link_id);
    // The Worker's link (create_plan, /api/plan/link), opened in a browser.
    const input = readPlanInput({
      version: 4,
      unit: 'ft',
      rooms: [
        {
          id: 'r',
          outline: [
            { x: 0, y: 0 },
            { x: 12, y: 0 },
            { x: 12, y: 10 },
            { x: 0, y: 10 },
          ],
        },
      ],
    });
    if (!input.ok) throw new Error('the fixture plan must be valid');
    const worker = await planLink(input.plan, SITE);
    const ref = (await linkRef(worker))!;
    expect(ref.link_kind).toBe('s');
    expect((await linkRef(new URL(worker).href))!.link_id).toBe(ref.link_id);
    expect(ref.link_id).toBe(sha12(new URL(worker).hash.slice('#s='.length)));
  });

  it('names every link form, read in the order the planner reads them', async () => {
    const cases: [string, string, string][] = [
      [`${SITE}#s=QUJD`, 's', 'QUJD'],
      [`${SITE}#j=e30`, 'j', 'e30'],
      [`${SITE}#p=ft;room:Bed:12x11`, 'p', 'ft;room:Bed:12x11'],
      [`${SITE}#plan={"rooms":[]}`, 'plan', '{"rooms":[]}'],
      [`${SITE}?plan={"rooms":[]}`, 'plan', '{"rooms":[]}'],
      [`${SITE}?config=eyJ+a30=`, 'config', 'eyJ+a30='],
      // A readable link comes first, as `readSharePayload` reads it.
      [`${SITE}?config=e30#p=ft;room:A:3x3`, 'p', 'ft;room:A:3x3'],
    ];
    for (const [href, kind, payload] of cases) {
      expect(linkPayload(href), href).toEqual({ kind, payload });
      expect(await linkRef(href), href).toEqual({
        link_id: sha12(payload),
        link_kind: kind,
        link_length: href.length,
        payload_length: payload.length,
      });
    }
  });

  it('keeps its id when a chat app or the browser re-encodes the link', async () => {
    const plain = `${SITE}#p=ft;room:Living room:12x10`;
    const ids = await Promise.all(
      [
        plain,
        new URL(plain).href, // the browser: the space as %20
        `${SITE}#p=ft%3Broom%3ALiving%20room%3A12x10`,
      ].map(async (h) => (await linkRef(h))!.link_id),
    );
    expect(new Set(ids).size).toBe(1);
    // `?config=` with a `+` turned into a space keeps the `+`, and the plan text its length.
    const spaced = (await linkRef(`${SITE}?config=eyJ a30=`))!;
    const escaped = (await linkRef(`${SITE}?config=eyJ%2Ba30=`))!;
    expect(spaced.link_id).toBe(escaped.link_id);
    expect(spaced.payload_length).toBe(escaped.payload_length);
  });

  it('differs between links, and holds nothing of the link', async () => {
    const a = (await linkRef(`${SITE}#p=ft;room:Secret_Room:12x11`))!.link_id;
    const b = (await linkRef(`${SITE}#p=ft;room:Secret_Room:12x12`))!.link_id;
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
  });

  it('is absent for a URL with no plan', async () => {
    expect(await linkRef(SITE)).toBeNull();
    expect(await linkRef(`${SITE}faq/#top`)).toBeNull();
    expect(await linkRef('not a url')).toBeNull();
  });
});

describe('the plan in a link, for analytics', () => {
  it('is lengths and a version: the compact JSON, the format version, the name', () => {
    const plan = { ...starterPlan(), name: 'Bedroom 🛏' };
    expect(planLinkFacts(plan)).toEqual({
      plan_json_length: JSON.stringify(compact(plan)).length,
      plan_version: 4,
      name_length: 9,
    });
    // A link read from an older document says that document's version.
    expect(
      planLinkFacts(plan, { roomDims: { width: 10, height: 10 }, items: [] }).plan_version,
    ).toBe(3);
    expect(JSON.stringify(planLinkFacts(plan))).not.toContain('Bedroom');
  });

  it("gives the app's own link a compression ratio: payload over JSON", async () => {
    const plan = starterPlan();
    const url = await buildPlanUrl(SITE, plan, { compress: true });
    const ref = (await linkRef(url))!;
    const facts = planLinkFacts(plan);
    expect(ref.link_length).toBe(url.length);
    expect(ref.payload_length).toBe(new URL(url).hash.length - '#s='.length);
    expect(ref.payload_length / facts.plan_json_length).toBeLessThan(1);
    const plain = (await linkRef(await buildPlanUrl(SITE, plan, { compress: false })))!;
    // Base64 of the JSON itself: 4 characters for every 3.
    expect(plain.payload_length).toBe(Math.ceil((facts.plan_json_length * 4) / 3));
  });
});
