import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { isProblem, withoutOfflineNoise } from './problems';
import { isNarrow, openStep } from './ui';
import fs from 'node:fs';

// Service workers and offline mode, in every engine; this runs against `wrangler dev`
// (which applies public/_headers) by default, or a server you start yourself via E2E_BASE_URL.

const legacyLink: string = JSON.parse(
  fs.readFileSync(
    new URL('../src/core/__fixtures__/original-share-links.json', import.meta.url),
    'utf8',
  ),
).ftIn.url;

async function ready(page: Page) {
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
}

/** Resolve once the service worker is active AND controls this page (precache is complete by then). */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 })
    .toBe(true);
}

function watchProblems(context: BrowserContext, problems: string[]) {
  context.on('console', (m) => {
    if (isProblem(m)) problems.push(m.text());
  });
  context.on('weberror', (e) => problems.push(String(e.error())));
}

test('manifest is valid and the app is installable', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Page.getAppManifest / installability need CDP (Chromium)');
  await page.goto('/');
  await ready(page);
  await controlled(page);
  const cdp = await page.context().newCDPSession(page);
  const { url, errors, data } = await cdp.send('Page.getAppManifest');
  expect(url).toMatch(/\/manifest\.webmanifest$/);
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(manifest).toMatchObject({
    id: '/',
    name: 'Room Planner',
    short_name: 'Room Planner',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#4f46e5',
    background_color: '#f8fafc',
  });
  expect(
    manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}/${i.purpose}`),
  ).toEqual(expect.arrayContaining(['192x192/any', '512x512/any', '512x512/maskable']));
  expect(manifest.screenshots.map((s: { form_factor: string }) => s.form_factor).sort()).toEqual([
    'narrow',
    'wide',
  ]);
  const installability = await cdp.send('Page.getInstallabilityErrors');
  expect(installability.installabilityErrors).toEqual([]);
  for (const path of ['/manifest.webmanifest', '/pwa-512x512.png', '/screenshots/wide.webp']) {
    expect((await page.request.get(path)).ok()).toBe(true);
  }
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
});

test('the whole app works offline', async ({ page, context }) => {
  test.slow(); // WebKit/Firefox service workers are slower to install under load
  const problems: string[] = [];
  watchProblems(context, problems);

  await page.goto('/');
  await ready(page);
  await controlled(page);

  // A project name + a share link, created while online.
  await page.getByTitle('Click to rename').click();
  await page.getByLabel('Floor plan name').fill('Offline plan');
  await page.getByLabel('Floor plan name').press('Enter');
  await page.getByRole('button', { name: 'Share / Save' }).click();
  // The link is compressed asynchronously; wait for it before reading.
  await expect(page.locator('#share-url')).toHaveValue(/#s=/);
  const shareUrl = await page.locator('#share-url').inputValue();
  await page.getByLabel('Close modal').click();

  // The service worker never caches PostHog (cross-origin; its one runtime route is same-origin
  // page navigations).
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const req of await (await caches.open(name)).keys())
        urls.push(new URL(req.url).pathname);
    return urls;
  });
  expect(cached.length).toBeGreaterThan(8);
  expect(cached.filter((u) => /og-image|screenshots|\.map$/.test(u))).toEqual([]);
  expect(cached).toEqual(expect.arrayContaining(['/', '/help/', '/manifest.webmanifest']));

  await context.setOffline(true);

  // Reload `/` and use the planner.
  await page.reload();
  await ready(page);
  await expect(page.getByRole('heading', { name: 'Offline plan' })).toBeVisible();
  await openStep(page, 'furniture');
  await page.getByRole('button', { name: 'Add Item', exact: true }).click();
  await expect(page.getByRole('button', { name: /^New Item,/ })).toBeVisible();
  await expect(page.getByTestId('save-status')).toContainText('Saved');

  // /help/ loads offline.
  await page.goto('/help/');
  await expect(
    page.getByRole('heading', { name: /Help & FAQ|Getting started/ }).first(),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Install & offline' })).toBeVisible();

  // A legacy ?config= link loads offline into the planner.
  expect(legacyLink).toContain('?config=');
  await page.goto('/' + legacyLink.slice(legacyLink.indexOf('?')));
  await ready(page);
  await expect(page.getByRole('heading', { name: 'Café Plan' })).toBeVisible();
  expect(new URL(page.url()).search).toBe('');

  // A #s= share link loads offline, opened fresh (from another page, as a clicked link would).
  // Not goto('/') + goto(link) + reload(): the hash change is same-document, and the reload could
  // race the first page's own boot (its history.replaceState aborted the reload under load).
  await page.goto('about:blank');
  await page.goto(shareUrl);
  await ready(page);
  await expect(page.getByTestId('room')).toBeVisible();

  // (The failed offline navigation below legitimately logs a network error; check before it.)
  expect(withoutOfflineNoise(problems)).toEqual([]);

  // Unknown URLs are not answered with the app shell.
  await page.goto('about:blank'); // WebKit keeps the old page when an offline navigation fails
  await page.goto('/definitely-not-a-page/').catch(() => {});
  await expect(page.getByTestId('room')).toHaveCount(0);

  await context.setOffline(false);
});

test('the service worker never answers /mcp or the discovery files', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await controlled(page);
  const fromWorker: string[] = [];
  page.on('response', (r) => {
    if (r.fromServiceWorker()) fromWorker.push(new URL(r.url()).pathname);
  });
  // A navigation (the app shell must not stand in for it) and a fetch, as an installed app would.
  const nav = await page.goto('/mcp');
  expect(nav!.fromServiceWorker()).toBe(false);
  await expect(page.getByTestId('room')).toHaveCount(0);
  await page.goto('/');
  await ready(page);
  await page.evaluate(() =>
    Promise.all([
      fetch('/mcp', { method: 'POST', body: '{}' }),
      fetch('/.well-known/ai-catalog.json'),
    ]),
  );
  expect(fromWorker.filter((p) => p.startsWith('/mcp') || p.startsWith('/.well-known'))).toEqual(
    [],
  );
});

/**
 * A "new build": the same worker under another URL is an update, and it waits, because the page is
 * controlled by the old one (as an installed app on a phone keeps it). When it applies at once, the
 * page may reload onto it before this resolves (Firefox does): that navigation ends the evaluate,
 * which is fine; the caller checks the outcome.
 */
async function installNextBuild(page: Page) {
  await page
    .evaluate(async () => {
      const reg = await navigator.serviceWorker.register('/sw.js?build=next', { scope: '/' });
      await new Promise<void>((resolve) => {
        const done = () =>
          reg.waiting || reg.active?.scriptURL.endsWith('?build=next')
            ? resolve()
            : setTimeout(done, 100);
        done();
      });
    })
    .catch((error: unknown) => {
      if (!/Execution context was destroyed/.test(String(error))) throw error;
    });
}

/** The query of the worker controlling the page: '' for the build loaded, '?build=next' after. */
const workerUrl = (page: Page) =>
  page.evaluate(() => new URL(navigator.serviceWorker.controller!.scriptURL).search);

/** Count the page's loads from now on (an update reloads it). */
function countLoads(page: Page) {
  const seen = { loads: 0 };
  page.on('load', () => seen.loads++);
  return seen;
}

/** Make the tab hidden (or visible again), as switching tabs or apps does. */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

/** Whether this page shows "Update available" before it reloads (read after the reload). */
async function watchUpdateToast(page: Page) {
  await page.evaluate(() =>
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="pwa-toast"]')?.textContent?.includes('Update')) {
        sessionStorage.setItem('update-toast-shown', '1');
      }
    }).observe(document.body, { subtree: true, childList: true }),
  );
  return async () =>
    (await page.evaluate(() => sessionStorage.getItem('update-toast-shown'))) === '1';
}

/** An edit (a piece added): undo history, which an update must not throw away. */
async function edit(page: Page) {
  await openStep(page, 'furniture');
  await page.getByRole('button', { name: 'Add Item', exact: true }).click();
  await expect(page.getByTestId('save-status')).toContainText('Saved');
}

/** Run `fn` while pressing a key every second: the user is active, so a visible tab waits. */
async function whileActive(page: Page, fn: () => Promise<void>) {
  let active = true;
  const typing = (async () => {
    while (active) {
      await page.keyboard.press('Shift');
      await page.waitForTimeout(1000);
    }
  })();
  try {
    await fn();
  } finally {
    active = false;
    await typing;
  }
}

test('a build that installed while the app was open takes over at the next start', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  await edit(page); // something to lose: the build waits, and the toast offers it
  await installNextBuild(page);
  await expect(page.getByTestId('pwa-toast')).toContainText('Update available');
  expect(await workerUrl(page)).toBe('');

  // The next start: the waiting build takes over before the planner mounts, with one reload.
  // (Leaving the old page does not apply it: the next page was already fetched by the old worker.)
  const seen = countLoads(page);
  await page.reload();
  await ready(page);
  await expect.poll(() => workerUrl(page)).toBe('?build=next');
  expect(seen.loads).toBe(2);
  // The planner is up, on the new build, with the edit (it was saved).
  await openStep(page, 'furniture');
  await expect(page.getByRole('button', { name: /^New Item,/ })).toBeVisible();
});

test('a build that installs right after the page loaded applies at once, before any input', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  const seen = countLoads(page);
  const toastShown = await watchUpdateToast(page);
  // Nothing pressed yet, nothing edited: the new build takes over and the page reloads onto it,
  // with no "Update available" toast.
  await installNextBuild(page);
  await expect.poll(() => seen.loads).toBe(1);
  await ready(page);
  expect(await workerUrl(page)).toBe('?build=next');
  expect(await toastShown()).toBe(false);
  await expect(page.getByTestId('room').first()).toBeVisible();
});

test('in a visible tab with nothing to lose, an update applies once the user pauses', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  const toastShown = await watchUpdateToast(page);
  const seen = countLoads(page);
  // Active (a key every second) while it installs: it waits, with no toast (nothing to lose).
  await whileActive(page, () => installNextBuild(page));
  expect(seen.loads).toBe(0);
  // Then a pause of a few seconds: it applies.
  await expect.poll(() => seen.loads, { timeout: 15_000 }).toBe(1);
  await ready(page);
  expect(await workerUrl(page)).toBe('?build=next');
  expect(await toastShown()).toBe(false);
});

test('a tab that goes to the background with nothing edited moves to the new build', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  const seen = countLoads(page);
  await whileActive(page, () => installNextBuild(page)); // active: a visible tab would wait
  await page.keyboard.press('Shift');
  await setHidden(page, true);
  // Well before the pause a visible tab waits for: the background applied it.
  await expect.poll(() => seen.loads, { timeout: 3_000 }).toBe(1);
  await ready(page);
  expect(await workerUrl(page)).toBe('?build=next');
});

test('an update never applies by itself while there is undo history', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  await edit(page);
  await installNextBuild(page);
  // Something to lose: the toast offers it, and neither a pause nor the background applies it.
  await expect(page.getByTestId('pwa-toast')).toContainText('Update available');
  const seen = countLoads(page);
  await setHidden(page, true);
  await page.waitForTimeout(6_500);
  await setHidden(page, false);
  expect(seen.loads).toBe(0);
  expect(await workerUrl(page)).toBe('');
  await expect(page.getByTestId('pwa-toast')).toContainText('Update available');
});

test('the "Update available" toast applies the update when the user clicks Reload', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  await edit(page);
  await installNextBuild(page);
  const toast = page.getByTestId('pwa-toast');
  await expect(toast).toContainText('Update available');
  const seen = countLoads(page);
  await toast.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => seen.loads).toBe(1);
  await ready(page);
  expect(await workerUrl(page)).toBe('?build=next');
  // The edit was saved: still there on the new build.
  await openStep(page, 'furniture');
  await expect(page.getByRole('button', { name: /^New Item,/ })).toBeVisible();
});

test('pages opened online open offline later, and only they are kept', async ({
  page,
  context,
}) => {
  test.slow();
  await page.goto('/');
  await ready(page);
  await controlled(page);
  // Opened online (a ChatGPT referral carries ?utm_source=): kept, once, as HTML, and nothing else.
  await page.goto('/faq/?utm_source=chatgpt.com');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/guides/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const kept = await page.evaluate(async () => {
    const cache = await caches.open('pages');
    return Promise.all(
      (await cache.keys()).map(async (req) => [
        new URL(req.url).pathname + new URL(req.url).search,
        (await cache.match(req))!.headers.get('content-type') ?? '',
      ]),
    );
  });
  expect(kept.map(([p]) => p).sort()).toEqual(['/faq/', '/guides/']);
  for (const [path, type] of kept) expect(type, path).toMatch(/^text\/html/);

  // Offline. (In Firefox, Playwright's offline mode does not reach the service worker, whose fetch
  // still gets the network: there, this half passes without proving much. Chromium and WebKit
  // really are offline.)
  await context.setOffline(true);
  await page.goto('about:blank');
  await page.goto('/faq/');
  await expect(page.getByRole('heading', { name: /FAQ|Frequently asked/i }).first()).toBeVisible();
  await page.goto('/guides/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // Never opened: never answered with the planner or with one of the pages kept (Chromium and
  // WebKit show their offline error; Firefox, above, fetches the page).
  await page.goto('about:blank'); // WebKit keeps the old page when an offline navigation fails
  await page.goto('/privacy/').catch(() => null);
  await expect(page.getByTestId('room')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: /Frequently asked questions|Room layout guides/ }),
  ).toHaveCount(0);
  await context.setOffline(false);
});

test('install button appears on beforeinstallprompt and hides once installed', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  // Desktop: in the header. Phones: at the end of the bottom sheet, so open that first.
  if (isNarrow(page)) await openStep(page, 'room');
  await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(e, {
      prompt: () => {
        (window as unknown as { __prompted: boolean }).__prompted = true;
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(e);
  });
  const button = page.getByRole('button', { name: 'Install app' });
  await expect(button).toBeVisible();
  await button.click();
  expect(
    await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted),
  ).toBe(true);
  await expect(button).toHaveCount(0);
});

test('asks for persistent storage once, after the first save', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __persistCalls: number }).__persistCalls = 0;
    // Patch the prototype: WebKit hands out per-access wrappers / ignores instance assignment.
    const storage = Object.getPrototypeOf(navigator.storage);
    Object.defineProperty(storage, 'persist', {
      configurable: true,
      value: () => {
        (window as unknown as { __persistCalls: number }).__persistCalls++;
        return Promise.resolve(true);
      },
    });
    Object.defineProperty(storage, 'persisted', {
      configurable: true,
      value: () => Promise.resolve(false),
    });
  });
  await page.goto('/');
  await ready(page);
  // The first autosave of a new visitor's plan is the first successful save.
  const calls = () =>
    page.evaluate(() => (window as unknown as { __persistCalls: number }).__persistCalls);
  await expect.poll(calls).toBe(1);
  await openStep(page, 'furniture');
  await page.getByRole('button', { name: 'Add Item', exact: true }).click();
  await expect(page.getByTestId('save-status')).toContainText('Saved');
  expect(await calls()).toBe(1);
});
