/**
 * The page's own properties (analytics.ts `setPageProps`), which the snippet's `before_send` adds to
 * every event (src/lib/posthogSnippet.test.ts), and whether this device sends analytics at all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyticsAllowed, setPageProps } from './analytics';

afterEach(() => {
  vi.unstubAllGlobals();
});

const memoryStorage = (items: Record<string, string> = {}) => ({
  getItem: (key: string) => items[key] ?? null,
  setItem: (key: string, value: string) => void (items[key] = value),
  removeItem: (key: string) => void delete items[key],
});

describe('setPageProps', () => {
  it("keeps the page's properties in its memory, null removing one", () => {
    const win: { rpPageProps?: Record<string, unknown> } = {
      rpPageProps: { display_mode: 'browser' },
    };
    vi.stubGlobal('window', win);
    setPageProps({ open_dialog: 'none', rooms_on_plan: 1 });
    setPageProps({ open_dialog: 'share', sheet_detent: 'half' });
    setPageProps({ sheet_detent: null, first_visit: false });
    expect(win.rpPageProps).toEqual({
      display_mode: 'browser',
      open_dialog: 'share',
      rooms_on_plan: 1,
      first_visit: false,
    });
  });

  it('starts the object when the snippet has not (tests, analytics off), and never throws', () => {
    const win: { rpPageProps?: Record<string, unknown> } = {};
    vi.stubGlobal('window', win);
    setPageProps({ pieces_on_plan: 3 });
    expect(win.rpPageProps).toEqual({ pieces_on_plan: 3 });
    vi.stubGlobal('window', undefined);
    expect(() => setPageProps({ pieces_on_plan: 4 })).not.toThrow();
  });
});

describe('analyticsAllowed', () => {
  const stub = (nav: Record<string, unknown>, items: Record<string, string> = {}, on = true) => {
    vi.stubGlobal('window', { localStorage: memoryStorage(items), rpAnalyticsOn: on });
    vi.stubGlobal('navigator', nav);
  };

  it('is off where the snippet did not start PostHog (tests, localhost)', () => {
    stub({}, {}, false);
    expect(analyticsAllowed()).toBe(false);
    vi.stubGlobal('window', undefined);
    expect(analyticsAllowed()).toBe(false);
  });

  it('is on unless turned off on the help page, or the browser asks not to be tracked', () => {
    stub({ doNotTrack: 'unspecified' });
    expect(analyticsAllowed()).toBe(true);
    stub({}, { 'rp:analytics-optout': '1' });
    expect(analyticsAllowed()).toBe(false);
    stub({ doNotTrack: '1' });
    expect(analyticsAllowed()).toBe(false);
    stub({ msDoNotTrack: 'yes' });
    expect(analyticsAllowed()).toBe(false);
    stub({ globalPrivacyControl: true });
    expect(analyticsAllowed()).toBe(false);
  });
});
