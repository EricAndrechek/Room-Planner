import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { animationsSettled } from './ui';

// Layout shift (CLS) on a phone through a typical session. Real phones on Chrome reported a poor
// CLS (p75 0.5-0.7) on the planner because the bottom sheet moved its layout box when the
// on-screen keyboard came or went and at start-up; those moves follow no tap, so they count.
// This walks the same flow with real (CDP) touch input and fails when CLS, scored like web-vitals
// (and so PostHog) score it, reaches 0.1, Google's "good" limit.
//
// The layout-shift API is Chromium-only, so the spec runs in `chromium` (the required job) and
// `mobile-chrome`, at a short phone screen (where the sheet's guessed and measured heights differ).

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'layout-shift entries are Chromium-only',
);
test.use({ viewport: { width: 360, height: 664 }, hasTouch: true, isMobile: true });

/** Google's limit for a "good" CLS. */
const GOOD_CLS = 0.1;

interface Shift {
  value: number;
  hadRecentInput: boolean;
  startTime: number;
  sources: string[];
}

/**
 * Before the page loads: record every layout shift (buffered, so start-up counts too), and stand
 * in for the visual viewport so the on-screen keyboard can be simulated (Playwright has none).
 */
const record = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __shifts: Shift[]; __kb: number };
    w.__shifts = [];
    w.__kb = 0;
    const name = (n: Node | null) => {
      if (!(n instanceof Element)) return n ? `#text in ${n.parentElement?.tagName ?? '?'}` : '?';
      const id = n.getAttribute('data-testid') ?? n.getAttribute('data-ph') ?? n.id;
      return `${n.tagName.toLowerCase()}${id ? `[${id}]` : ''}.${[...n.classList].slice(0, 4).join('.')}`;
    };
    const rect = (r: DOMRectReadOnly) => `${Math.round(r.y)}+${Math.round(r.height)}`;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
        startTime: number;
        sources: {
          node: Node | null;
          previousRect: DOMRectReadOnly;
          currentRect: DOMRectReadOnly;
        }[];
      }[]) {
        w.__shifts.push({
          value: e.value,
          hadRecentInput: e.hadRecentInput,
          startTime: e.startTime,
          sources: e.sources.map(
            (s) => `${name(s.node)} y ${rect(s.previousRect)} -> ${rect(s.currentRect)}`,
          ),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });

    class FakeViewport extends EventTarget {
      get height() {
        return window.innerHeight - w.__kb;
      }
      get width() {
        return window.innerWidth;
      }
      offsetTop = 0;
      offsetLeft = 0;
      pageTop = 0;
      pageLeft = 0;
      scale = 1;
    }
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: new FakeViewport(),
    });
  });

/**
 * CLS as web-vitals computes it: shifts with no tap or key press in the 500 ms before them, grouped
 * into session windows (a gap under 1 s, at most 5 s long); the score is the largest window.
 */
function cls(shifts: Shift[]): { value: number; window: Shift[] } {
  let best: Shift[] = [];
  let bestValue = 0;
  let current: Shift[] = [];
  let value = 0;
  for (const s of shifts) {
    if (s.hadRecentInput) continue;
    const first = current[0];
    const last = current[current.length - 1];
    if (
      first &&
      last &&
      s.startTime - last.startTime < 1000 &&
      s.startTime - first.startTime < 5000
    ) {
      current.push(s);
      value += s.value;
    } else {
      current = [s];
      value = s.value;
    }
    if (value > bestValue) {
      bestValue = value;
      best = [...current];
    }
  }
  return { value: bestValue, window: best };
}

const center = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** A finger drag through the browser's own input pipeline (not synthetic DOM events). */
async function touchDrag(
  cdp: CDPSession,
  page: Page,
  from: { x: number; y: number },
  dy: number,
  dx = 0,
) {
  const at = (i: number) => [{ x: from.x + (dx * i) / 12, y: from.y + (dy * i) / 12 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= 12; i++) {
    await page.waitForTimeout(50);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await animationsSettled(page);
}

/** The on-screen keyboard (simulated) comes up over `px` of the screen, or goes (0). */
const keyboard = (page: Page, px: number) =>
  page.evaluate((px) => {
    (window as unknown as { __kb: number }).__kb = px;
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, px);

test('a phone session (first visit, sheet, steps, furniture, typing) keeps CLS good', async ({
  page,
}) => {
  // About 30 s of deliberate pauses between steps (each starts a new CLS window).
  test.setTimeout(60_000);
  await record(page);
  const cdp = await page.context().newCDPSession(page);
  const sheet = page.getByTestId('sidebar');
  const header = page.getByTestId('sheet-header');
  const handle = page.getByRole('button', { name: 'Resize editor' });
  const pause = () => page.waitForTimeout(1100); // > 1 s: the next shift starts a new window

  // First visit from a ChatGPT link: empty storage, the visitor's own empty room, the sheet at half.
  await page.goto('/?utm_source=chatgpt.com');
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(1200); // start-up, and the plan's first fit (500 ms)
  await expect(sheet).toHaveAttribute('data-detent', 'half');

  // Drag the sheet by its header up to full, down to half, to peek and back up.
  for (const [dy, to] of [
    [-300, 'full'],
    [260, 'half'],
    [240, 'peek'],
    [-200, 'half'],
  ] as const) {
    const h = await center(header);
    await touchDrag(cdp, page, { x: h.x, y: h.y - 10 }, dy);
    await expect(sheet).toHaveAttribute('data-detent', to);
    await pause();
  }

  // Tap the handle through every height.
  for (const to of ['full', 'peek', 'half'] as const) {
    await handle.tap();
    await expect(sheet).toHaveAttribute('data-detent', to);
    await animationsSettled(page);
    await pause();
  }

  // Open the example (a new plan, in the Items step), switch steps, add a piece.
  await page.getByRole('button', { name: 'Try the example' }).tap();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();
  await animationsSettled(page);
  await pause();
  await page.getByRole('button', { name: /^1\. Room/ }).tap();
  await animationsSettled(page);
  await pause();
  await page.getByRole('button', { name: /^2\. Items/ }).tap();
  await animationsSettled(page);
  await pause();
  await page.getByRole('button', { name: 'Add Item', exact: true }).tap();
  await animationsSettled(page);
  await pause();

  // Select a piece on the plan and drag it.
  await page.getByRole('button', { name: /^Bed,/ }).tap();
  await animationsSettled(page);
  await pause();
  await touchDrag(cdp, page, await center(page.getByRole('button', { name: /^Bed,/ })), 20, 20);
  await pause();

  // Open a dialog and close it.
  await page.getByRole('button', { name: 'Open file browser' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await animationsSettled(page);
  await pause();

  // Type in a field: the keyboard comes up a moment after the tap, and goes again.
  const field = page
    .getByTestId('furniture-card')
    .first()
    .getByLabel(/^Width of /);
  await field.scrollIntoViewIfNeeded();
  await field.tap();
  await page.waitForTimeout(600);
  await keyboard(page, 300);
  await page.waitForTimeout(600);
  await keyboard(page, 0);
  await pause();

  const shifts = await page.evaluate(() => (window as unknown as { __shifts: Shift[] }).__shifts);
  const { value, window: largest } = cls(shifts);
  const worst = largest
    .map((s) => `${s.value.toFixed(4)} at ${Math.round(s.startTime)} ms: ${s.sources.join(' | ')}`)
    .join('\n');
  test.info().annotations.push({ type: 'CLS', description: value.toFixed(4) });
  expect(value, `CLS ${value.toFixed(3)}; its largest window:\n${worst}`).toBeLessThan(GOOD_CLS);
});
