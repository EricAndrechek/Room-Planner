import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 43291);
// Set E2E_BASE_URL to test an already-running server (e.g. `wrangler dev`); no webServer is started.
// Empty counts as unset (the cross-browser workflow sets it to '' on PRs).
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || undefined;
// Default server: the real Worker + assets under `wrangler dev --local` (workerd, built dist/), so
// /mcp, /api/*, /.well-known/search, the md-router and _headers behave as in production, with zero
// Cloudflare requests (Workers Free counts every run_worker_first request, previews included).
// Every project uses it, WebKit included. It is served over HTTPS (wrangler's own self-signed
// certificate, generated at start, nothing committed) because the CSP in _headers has
// `upgrade-insecure-requests`, which WebKit (unlike Chromium/Firefox) does not exempt for
// http://localhost: over http every subresource would be upgraded to https and fail.
// wrangler dev must never reach for the Cloudflare API: no token, no telemetry. --local-upstream
// keeps request URLs on localhost (the custom_domain route would otherwise rewrite the host).
const ORIGIN = `https://localhost:${PORT}`;
const WRANGLER = `pnpm exec wrangler dev --local --local-protocol https --port ${PORT} --ip localhost --local-upstream localhost:${PORT}`;
// Chromium rejects a service worker script fetched over a self-signed certificate even with
// ignoreHTTPSErrors; this flag makes it accept the certificate everywhere (Chromium projects only).
const chromiumTLS = { launchOptions: { args: ['--ignore-certificate-errors'] } };
const WRANGLER_ENV = {
  CLOUDFLARE_API_TOKEN: '',
  CLOUDFLARE_ACCOUNT_ID: '',
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_LOG: 'warn',
};
// Specs that need a server applying _headers read this (csp.spec.ts).
if (!EXTERNAL_BASE_URL) process.env.E2E_WORKER = '1';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: EXTERNAL_BASE_URL ?? ORIGIN,
    ignoreHTTPSErrors: true, // wrangler's self-signed certificate
    trace: 'retain-on-failure',
  },
  // `chromium` is the only project the required `ci` job runs (`pnpm test:e2e`). The rest run in the
  // advisory cross-browser workflow (`pnpm test:e2e:all`); see docs/TESTING.md.
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        ...chromiumTLS,
      },
    },
    {
      name: 'webkit',
      timeout: 60_000, // WebKit/Firefox/emulated mobile are slower than Chromium
      use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'firefox',
      timeout: 60_000,
      use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
    },
    { name: 'mobile-safari', timeout: 60_000, use: { ...devices['iPhone 15'] } },
    { name: 'mobile-chrome', timeout: 60_000, use: { ...devices['Pixel 7'], ...chromiumTLS } },
  ],
  webServer: EXTERNAL_BASE_URL
    ? undefined
    : {
        // Builds first so the spec always runs against the current output.
        command: `pnpm run build && ${WRANGLER}`,
        url: `${ORIGIN}/`,
        ignoreHTTPSErrors: true,
        env: { ...WRANGLER_ENV, ...(process.env.CI ? { CI: process.env.CI } : {}) },
        // Never reuse: a leftover server on this port could silently serve a stale dist.
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
