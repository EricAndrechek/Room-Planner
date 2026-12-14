# Testing

## What runs where

| Where                                                                  | What                                                                                         | Blocks merge? |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------- |
| `.github/workflows/ci.yml` (job `ci`)                                  | check, lint, test, build, Playwright **chromium** only                                       | yes (ruleset) |
| `.github/workflows/cross-browser.yml`                                  | Playwright `webkit`, `firefox`, `mobile-safari`, `mobile-chrome`                             | no (advisory) |
| cross-browser on `pull_request`, daily `schedule`, `workflow_dispatch` | the checked-out ref, built and served on the runner (never Cloudflare)                       |               |
| `.github/workflows/prod-smoke.yml`                                     | daily + manual: fewer than 20 curl requests against production (home, agents, MCP, API, 404) | no            |
| `.github/workflows/speed-weekly.yml`                                   | Mondays + manual: Lighthouse (3 mobile + 3 desktop loads of production) against budgets      | no            |

**Full suites never run against Cloudflare.** The Worker is on Workers Free (100k requests a day,
account-wide; every `run_worker_first` route counts, `*.workers.dev` previews included), and one full
suite is tens of thousands of requests. So Playwright serves the real Worker and `dist/` locally with
`wrangler dev --local` (workerd: `/mcp`, `/api/*`, `/.well-known/search`, the Markdown router and
`_headers` behave as in production, no Cloudflare account or token). Production gets only
`prod-smoke`. The `base_url` input of cross-browser is a rare manual escape hatch and is refused for
any URL unless `allow_remote` is set.

Never name a job in `cross-browser.yml` `ci`; the ruleset requires only `ci`.

## Running locally

```sh
pnpm exec playwright install --with-deps chromium webkit firefox   # once

pnpm test:e2e                                  # chromium only (what CI requires), on wrangler dev
pnpm test:e2e:all                              # every project, local build
pnpm exec playwright test --project=webkit     # one project
```

Projects: `chromium`, `webkit` (desktop Safari engine; macOS WebKit is the closest to real Safari
you can run here), `firefox`, `mobile-safari` (iPhone 15, WebKit, touch), `mobile-chrome` (Pixel 7).

### Servers

Playwright builds, then starts one server for every project: `wrangler dev --local` on
`https://localhost:43291`, with wrangler's own self-signed certificate (generated at start, nothing
committed; Playwright runs with `ignoreHTTPSErrors`). HTTPS matters for WebKit: unlike Chromium and
Firefox it does not exempt `http://localhost` from the CSP's `upgrade-insecure-requests`, so over
plain http every subresource would be upgraded to https and fail. Over https the Worker, header, CSP
and service-worker specs run on all five projects.

`E2E_BASE_URL` skips the web server and tests a server you started yourself (for example
`pnpm dev:worker`). Do not point it at production or a `*.workers.dev` preview: that spends Workers
Free quota (100k requests a day for the whole account), and a full suite can burn a third of it.

```sh
E2E_BASE_URL=http://localhost:8787 pnpm test:e2e   # plain http: WebKit specs that need https skip   # after: pnpm dev:worker
```

In GitHub, Actions > Cross-browser > Run workflow tests the chosen ref locally. `base_url` is rare,
manual and costs Worker quota; it fails unless `allow_remote` is also true.

### Starting state

A first visit (nothing stored, no plan in the link) starts on an empty 12' × 12' room of the
visitor's own, "My room", in Room Setup; `e2e/first-visit.spec.ts` covers it, its "Try the example"
button and a plan link on a first visit. Specs that work on the example's pieces (Bed, Desk, its door
and window) call `startFromExample()` from `e2e/storage.ts` before the first `goto`: it seeds the
example as the unsaved working plan in the Items step, what a first visit opened before. Its units
count as chosen, as "Example bedroom"'s do, so a size typed in another unit there is echoed, not
adopted; specs about a first plan taking the unit typed start from a plain first visit
(`size-entry.spec.ts`, `first-visit.spec.ts`).

### Mobile projects

`mobile-safari`/`mobile-chrome` run the same specs as desktop plus `e2e/mobile.spec.ts` (tap, touch
drag via pointer events, share round-trip, no horizontal overflow). Below 768px the sidebar is a
bottom sheet over the plan, resting at `peek`, `half` (where a session starts) or `full` height
(`data-detent` on `[data-testid="sidebar"]`), and the step buttons read "1. Room" / "2. Items". Specs
reach the sidebar through `openStep()` (opens a collapsed sheet) and collapse it with `viewPlan()`,
both in `e2e/ui.ts`, which work on both layouts; `setDetent()` sets a height. `e2e/sheet.spec.ts`
covers the sheet itself at a phone-sized viewport in every project (so the required chromium job runs
it): detents by tap, keyboard and drag, the plan fitting above it, piece/card sync and the on-screen
keyboard (simulated with a stand-in `visualViewport`). Only the mouse drag/rotate test in
`planner.spec.ts` is desktop-only (its touch twin is in `mobile.spec.ts`).

`e2e/layout-shift.spec.ts` guards mobile CLS: at a 360x664 touch screen it walks a first visit
(sheet drags and taps, steps, Add item, a piece dragged, a dialog, typing with the simulated
keyboard) with real CDP touch input, scores the buffered `layout-shift` entries the way web-vitals
(and PostHog) do, and fails at 0.1. The `layout-shift` API is Chromium-only, so it runs in
`chromium` and `mobile-chrome` and skips elsewhere. On failure the message lists the largest
window's shifts and the elements that moved. Anything that moves the sheet or other large UI
without a tap right before it (keyboard, timers, start-up) should use `transform`, not
`top`/`bottom`/`height`/padding, or it counts.

On iOS (`mobile-safari`), PNG/PDF export opens the share sheet (Save Image / Save to Files) instead of
a blob download, falling back to a download if sharing is refused; `export.spec.ts` stubs
`navigator.share` there to check the shared file.

### Browser-specific skips and quirks

Some specs are skipped per engine with a reason in the spec (CDP installability checks are
Chromium-only). A skip is a note in the test output, not a silent pass.

Engine quirks the specs account for (none are app bugs):

- Download names: macOS WebKit reports them NFD-normalized (`café` as `e` + combining accent) and
  Linux WebKit replaces spaces with `_`; `export.spec.ts` compares the name in the app's spelling.
- Playwright's Firefox crashes the page when a `getByRole('dialog', { name })` lookup is followed by
  axe's `aria-dialog-name` rule (reproducible on a one-line static page), so the a11y spec finds
  dialogs by their heading before scanning.
- axe scans run with `reducedMotion: 'reduce'` and wait for animations to finish: a scan taken
  mid fade-in (a dialog, or the "Ready to work offline" toast) sees blended colors.
- Firefox logs PostHog's cookie-domain probe (`dmn_chk_…` rejected for `.com`) as an error;
  `e2e/problems.ts` tolerates it.

### Notifications

The daily run should only fail for a real regression. Each failing test is retried once on CI
(`retries: 1`; a pass on retry is reported as flaky, not failed), browser downloads are retried, and
a remote target must answer a retried `curl` before tests start, so a short outage or network blip
does not send a failure email.

## CSP

`public/_headers` keeps `'unsafe-inline'` in `script-src` as a source placeholder only.
`scripts/csp-hashes.mjs` (run after `astro build` by `build` and `build:ci`) replaces it in
`dist/_headers` with the `sha256-` hashes of every inline `<script>` in `dist/**/*.html`
(JSON-LD excluded) and fails the build if the CSP line or the token is missing.
`pnpm dev` / `astro preview` do not apply `_headers`.

## Cloudflare Browser Rendering (now "Browser Run")

Evaluated, not adopted. It drives Chrome only (Playwright/Puppeteer over CDP), so it adds no
Safari or Firefox coverage, and a Playwright-in-Actions chromium run already covers Chrome for free
with traces and reports. It is useful for rendering/screenshotting from a Worker, not for
cross-browser compatibility testing.

Real iOS/Android devices (touch quirks, iOS Safari viewport and storage behavior that desktop
WebKit emulation misses) would need a device cloud such as BrowserStack or LambdaTest. Paid; a
possible later option if the WebKit/mobile-safari projects stop catching Safari-only bugs.
