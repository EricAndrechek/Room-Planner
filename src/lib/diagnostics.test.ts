/**
 * What the planner reports when something does not work (lib/diagnostics.ts): a size entry with
 * its field, text and limit; a link, a pasted file, a stored plan or an export that failed, with a
 * capped sample; and nothing of the kind for something that worked. The privacy page describes
 * these properties (src/pages/privacy.astro): a change here is a change there.
 */
import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64Url } from '../core/share/codec';
import { buildPlanUrl } from '../core/share/plan';
import { MAX_SAMPLE } from '../core/sample';
import { boot } from './boot';
import {
  exportFailureProps,
  linkSample,
  readFailureProps,
  sizeEntryProps,
  pastedSample,
  textSample,
} from './diagnostics';
import { REPORTED_KEY, reportLoadProblems, reportWriteFailures } from './persist';
import { starterPlan } from './plans';
import { createProject } from './projects';
import { KEYS, createMemoryStorage, createPlanStore } from './storage';

const BASE = 'https://room-planner.andrechek.com/';
const NOW = new Date('2026-12-08T10:00:00Z');
const plainLink = (text: string) => `${BASE}#j=${bytesToBase64Url(new TextEncoder().encode(text))}`;

describe('a size entry that was not used as typed', () => {
  it('says which field, what was typed, what it was read as and the limit it hit', () => {
    expect(
      sizeEntryProps({
        field: 'room-width',
        text: ` 99'9" `,
        unitSystem: 'ft-in',
        feet: 99.75,
        reason: 'max',
        min: 3,
        max: 50,
      }),
    ).toEqual({
      field: 'room-width',
      units: 'ft-in',
      shape: `99'9"`,
      text: `99'9"`,
      reason: 'max',
      value_ft: 99.75,
      limit_ft: 50,
      limit: `50'`,
    });
    // The limit as the field shows it, in the plan's units.
    expect(
      sizeEntryProps({
        field: 'door-width',
        text: '0,2',
        unitSystem: 'm',
        feet: 0.656168,
        reason: 'min',
        min: 1,
        max: 12,
      }),
    ).toMatchObject({
      field: 'door-width',
      text: '0,2',
      reason: 'min',
      limit_ft: 1,
      limit: '0.3 m',
    });
  });

  it('no limit for an entry that could not be read, and no size', () => {
    const props = sizeEntryProps({
      field: 'item-depth',
      text: '4 pies 7',
      unitSystem: 'ft-in',
      reason: 'invalid',
      min: 0.1,
      max: 12,
    });
    expect(props).toEqual({
      field: 'item-depth',
      units: 'ft-in',
      shape: '9 pies 9',
      text: '4 pies 7',
      reason: 'invalid',
    });
  });

  it('the text is trimmed and cut to 40 characters, whatever is pasted in', () => {
    const props = sizeEntryProps({
      field: 'item-width',
      text: `  ${'12 feet and a bit more 🛋️ '.repeat(20)}`,
      unitSystem: 'ft-in',
      reason: 'invalid',
    });
    expect(String(props.text).length).toBeLessThanOrEqual(40);
    expect(String(props.text).startsWith('12 feet')).toBe(true);
    expect(String(props.shape).length).toBeLessThanOrEqual(12);
  });
});

describe('samples of what failed', () => {
  it('a link: its query and fragment, cut to 2,000 characters, and its whole length', () => {
    expect(linkSample(`${BASE}?config=abc#s=AAAA`)).toEqual({
      link_length: BASE.length + 18,
      link_sample: '?config=abc#s=AAAA',
    });
    const long = linkSample(`${BASE}#s=${'A'.repeat(9000)}`);
    expect(long.link_length).toBe(BASE.length + 3 + 9000);
    expect(long.link_sample).toHaveLength(MAX_SAMPLE);
    expect(linkSample('not a url')).toEqual({ link_length: 9, link_sample: 'not a url' });
  });

  it('pasted or stored text: its length and first 2,000 characters', () => {
    expect(textSample('{"a":1}')).toEqual({ length: 7, sample: '{"a":1}' });
    const long = textSample('x'.repeat(50_000));
    expect(long.length).toBe(50_000);
    expect(long.sample).toHaveLength(MAX_SAMPLE);
  });

  it('a paste that is not a plan or a link is counted, not sampled', () => {
    expect(pastedSample(' {"rooms": [}')).toEqual({ length: 13, sample: ' {"rooms": [}' });
    expect(pastedSample('[1,')).toEqual({ length: 3, sample: '[1,' });
    expect(pastedSample(`${BASE}#s=abc`)).toHaveProperty('sample', `${BASE}#s=abc`);
    expect(pastedSample('#p=room:10x12')).toHaveProperty('sample');
    expect(pastedSample('hunter2 my bank password')).toEqual({ length: 24, sample_withheld: true });
    expect(pastedSample('')).toEqual({ length: 0, sample_withheld: true });
  });

  it('why a document was not opened', () => {
    expect(readFailureProps({ problem: 'newer', version: 5 }, {})).toEqual({
      problem: 'newer',
      version: 5,
    });
    expect(readFailureProps({ problem: 'unsupported', why: ['no rooms'] }, {})).toEqual({
      problem: 'unsupported',
      error_message: 'no rooms',
    });
    expect(
      readFailureProps(
        {
          problem: 'invalid',
          issues: [{ path: ['items', 0, 'width'], message: 'Invalid input', code: 'too_small' }],
        },
        { items: [{ width: -3 }] },
      ),
    ).toEqual({
      problem: 'invalid',
      error_path: 'items.0.width',
      error_code: 'too_small',
      error_message: 'Invalid input',
      error_value: '-3',
    });
    expect(readFailureProps({ problem: 'invalid' }, {})).toEqual({ problem: 'invalid' });
  });

  it('an export that failed: what, the error, and the plan cut to 2,000 characters', () => {
    const plan = { ...starterPlan(), name: 'N'.repeat(5000) };
    const props = exportFailureProps('pdf', new TypeError('canvas is too large'), plan);
    expect(props).toMatchObject({
      action: 'pdf',
      error_name: 'TypeError',
      error_message: 'canvas is too large',
    });
    expect(String(props.plan_sample)).toHaveLength(MAX_SAMPLE);
    expect(exportFailureProps('copy_link', new Error('denied'))).toEqual({
      action: 'copy_link',
      error_name: 'Error',
      error_message: 'denied',
    });
  });
});

describe('a share link at start-up', () => {
  const fresh = () => createPlanStore(createMemoryStorage());

  it('one that opens reports nothing about its content', async () => {
    const href = await buildPlanUrl(BASE, { ...starterPlan(), name: 'Secret Plan Name' });
    const result = await boot(href, fresh(), NOW);
    expect(result.shared).not.toBeNull();
    expect(result.linkFailure).toBeUndefined();
    // Only lengths and the format version: no name, no plan.
    expect(result.link).toMatchObject({
      link_kind: 's',
      link_length: href.length,
      payload_length: new URL(href).hash.length - '#s='.length,
      plan_version: 4,
      name_length: 'Secret Plan Name'.length,
    });
    expect(result.link!.plan_json_length).toBeGreaterThan(0);
    expect(JSON.stringify(result.link)).not.toContain('Secret');
  });

  it('a damaged one reports where it failed and the link itself, capped', async () => {
    const href = `${BASE}#s=${'A'.repeat(5000)}`;
    const result = await boot(href, fresh(), NOW);
    expect(result.linkProblem).toEqual({ kind: 'damaged' });
    expect(result.linkFailure).toEqual({
      stage: 'decode',
      source: 'share',
      problem: 'damaged',
      link_id: expect.stringMatching(/^[0-9a-f]{12}$/),
      link_kind: 's',
      link_length: href.length,
      payload_length: 5000,
      link_sample: `#s=${'A'.repeat(MAX_SAMPLE - 3)}`,
    });
  });

  it('one whose plan is not valid reports the first failing field and its value', async () => {
    const doc = {
      version: 4,
      unit: 'ft',
      rooms: [{ id: 'r', outline: 'four walls' }],
      items: [],
    };
    const href = plainLink(JSON.stringify(doc));
    const result = await boot(href, fresh(), NOW);
    expect(result.linkProblem).toEqual({ kind: 'damaged' });
    expect(result.linkFailure).toMatchObject({
      stage: 'read',
      source: 'share',
      problem: 'invalid',
      // A lenient read drops the room it cannot use, so the plan fails for having no rooms: the
      // value received there shows why.
      error_path: 'rooms',
      error_code: 'too_small',
      error_value: '[{"id":"r","outline":"four walls"}]',
      link_length: href.length,
    });
    expect(result.linkFailure!.link_sample).toBe(href.slice(BASE.length));
  });

  it('one from a newer Room Planner reports its version', async () => {
    const result = await boot(plainLink('{"version":9,"rooms":[]}'), fresh(), NOW);
    expect(result.linkFailure).toMatchObject({
      stage: 'read',
      problem: 'newer',
      version: 9,
      plan_version: 9,
    });
  });
});

describe('storage that could not be read or written', () => {
  const NEWER = '{"id":"p-new","updatedAt":"2027-01-02T00:00:00.000Z","plan":{"version":9}}';
  const BROKEN =
    '{"id":"p-bad","plan":{"version":4,"unit":"ft","rooms":[{"id":"r","outline":7}],"items":[]}}';

  it('a start-up with nothing wrong reports nothing', () => {
    const s = createMemoryStorage();
    const store = createPlanStore(s);
    store.load(NOW);
    store.savePlans([createProject('Mine', starterPlan(), NOW)]);
    const again = createPlanStore(s);
    again.load(NOW);
    expect(again.loadProblems()).toEqual([]);
    const send = vi.fn();
    reportLoadProblems(again, send);
    expect(send).not.toHaveBeenCalled();
    expect(s.getItem(REPORTED_KEY)).toBeNull();
  });

  it('says why each stored plan was not opened, with a capped sample, once per stored text', () => {
    const s = createMemoryStorage({
      [KEYS.ui]: '{}',
      [KEYS.plans]: `[${NEWER},${BROKEN}]`,
      [KEYS.working]: '{"version":4,"unit":"ft","rooms":',
    });
    const store = createPlanStore(s);
    store.load(NOW);
    expect(store.loadProblems()).toEqual([
      expect.objectContaining({ where: 'plan', problem: 'newer', version: 9, sample: NEWER }),
      expect.objectContaining({
        where: 'plan',
        problem: 'invalid',
        error_path: 'rooms',
        error_value: '[{"id":"r","outline":7}]',
        sample: BROKEN,
        length: BROKEN.length,
      }),
      expect.objectContaining({ where: 'working', problem: 'not_json', length: 33 }),
    ]);
    const send = vi.fn();
    reportLoadProblems(store, send);
    expect(send.mock.calls.map(([event]) => event)).toEqual([
      'storage_load_failed',
      'storage_load_failed',
      'storage_load_failed',
    ]);
    // The next visit finds the same unreadable plans: they are not reported again.
    const next = createPlanStore(s);
    next.load(NOW);
    expect(next.loadProblems()).toHaveLength(3);
    reportLoadProblems(next, send);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('a plans key that is not a list is reported as such', () => {
    const s = createMemoryStorage({ [KEYS.ui]: '{}', [KEYS.plans]: '{"oops":true}' });
    const store = createPlanStore(s);
    store.load(NOW);
    expect(store.loadProblems()).toEqual([
      expect.objectContaining({ where: 'plans', problem: 'not_a_list', sample: '{"oops":true}' }),
    ]);
  });

  it('at most 5 per start-up, each sample cut to 2,000 characters', () => {
    const big = (i: number) => `{"id":"p${i}","plan":{"version":9,"name":"${'n'.repeat(5000)}"}}`;
    const s = createMemoryStorage({
      [KEYS.ui]: '{}',
      [KEYS.plans]: `[${Array.from({ length: 9 }, (_, i) => big(i)).join(',')}]`,
    });
    const store = createPlanStore(s);
    store.load(NOW);
    const problems = store.loadProblems();
    expect(problems).toHaveLength(5);
    for (const p of problems) expect(String(p.sample)).toHaveLength(MAX_SAMPLE);
  });

  it('the first failed write is reported with its key, size and error, and only the first', () => {
    const s = createMemoryStorage();
    const store = createPlanStore({
      ...s,
      setItem: () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      },
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const send = vi.fn();
    reportWriteFailures(store, send);
    const plan = starterPlan();
    store.saveWorking(plan);
    store.saveWorking(plan);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('storage_write_failed', {
      what: 'write',
      key: KEYS.working,
      size: JSON.stringify(plan).length,
      error_name: 'QuotaExceededError',
      error_message: 'The quota has been exceeded.',
    });
    error.mockRestore();
  });
});
