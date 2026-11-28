import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 43291);
// Set E2E_BASE_URL to test an already-running server (e.g. `wrangler dev`); no webServer is started.
// Empty counts as unset (the cross-browser workflow sets it to '' on PRs).
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || undefined;
// Default server: the real Worker + assets under `wrangler dev --local` (workerd, built dist/), so
// /mcp, /api/*, /.well-known/search, the md-router and _headers behave as in production, with zero
// Cloudflare requests (Workers Free counts every run_worker_first request, previews included).
// WebKit cannot use it: the CSP in _headers has `upgrade-insecure-requests`, which WebKit (unlike
// Chromium/Firefox) does not exempt for http://localhost, so every subresource fails. WebKit projects
// run against `astro preview` (static only; the Worker specs run in chromium/firefox anyway).
// E2E_SERVER=preview forces `astro preview` for everything.
const WEBKIT = ['webkit', 'mobile-safari'];
const PREVIEW_PORT = PORT + 1;
// Decided once in the main process (the argv is not the same in Playwright's workers; env is).
if (!process.env.E2E_PLAN && !EXTERNAL_BASE_URL) {
  const argv = process.argv;
  const picked = argv.flatMap((a, i) =>
    a.startsWith('--project=') ? [a.slice(10)] : a === '--project' ? [argv[i + 1] ?? ''] : [],
  );
  const wkCount = picked.filter((p) => WEBKIT.includes(p)).length;
  process.env.E2E_PLAN =
    process.env.E2E_SERVER === 'preview' || (picked.length > 0 && wkCount === picked.length)
      ? 'preview' // everything on astro preview
      : picked.length > 0 && wkCount === 0
        ? 'worker' // wrangler only
        : 'both'; // wrangler for the rest, preview (PORT+1) for WebKit
}
const PLAN = process.env.E2E_PLAN;
// Specs that need a server applying _headers read this (csp.spec.ts).
if (PLAN === 'worker' || PLAN === 'both') process.env.E2E_WORKER = '1';
const wkURL = PLAN === 'both' ? `http://localhost:${PREVIEW_PORT}` : undefined;
const PREVIEW = `pnpm exec astro preview --ignore-lock --port ${PORT} --host localhost`;
// wrangler dev must never reach for the Cloudflare API: no token, no telemetry. --local-upstream
// keeps request URLs on localhost (the custom_domain route would otherwise rewrite the host).
const WRANGLER = `pnpm exec wrangler dev --local --port ${PORT} --ip localhost --local-upstream localhost:${PORT}`;
const WRANGLER_ENV = {
  CLOUDFLARE_API_TOKEN: '',
  CLOUDFLARE_ACCOUNT_ID: '',
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_LOG: 'warn',
};
const wk = (use: object) => ({ use: { ...use, ...(wkURL ? { baseURL: wkURL } : {}) } });

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: EXTERNAL_BASE_URL ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  // `chromium` is the only project the required `ci` job runs (`pnpm test:e2e`). The rest run in the
  // advisory cross-browser workflow (`pnpm test:e2e:all`); see docs/TESTING.md.
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'webkit',
      timeout: 60_000, // WebKit/Firefox/emulated mobile are slower than Chromium
      ...wk({ ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } }),
    },
    {
      name: 'firefox',
      timeout: 60_000,
      use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
    },
    { name: 'mobile-safari', timeout: 60_000, ...wk({ ...devices['iPhone 15'] }) },
    { name: 'mobile-chrome', timeout: 60_000, use: { ...devices['Pixel 7'] } },
  ],
  webServer: EXTERNAL_BASE_URL
    ? undefined
    : {
        // Builds first so the spec always runs against the current output.
        command:
          PLAN === 'preview'
            ? `pnpm run build && ${PREVIEW}`
            : PLAN === 'both'
              ? `pnpm run build && (pnpm exec astro preview --ignore-lock --port ${PREVIEW_PORT} --host localhost & exec ${WRANGLER})`
              : `pnpm run build && ${WRANGLER}`,
        url: `http://localhost:${PORT}/`,
        env: { ...WRANGLER_ENV, ...(process.env.CI ? { CI: process.env.CI } : {}) },
        // Never reuse: a leftover server on this port could silently serve a stale dist.
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
