/**
 * PWA configuration (@vite-pwa/astro v2 -> @unplugin-pwa/vite -> Workbox generateSW).
 * Kept out of astro.config.mjs so the service-worker and manifest policy reads in one place.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const THEME = '#4f46e5';
const BACKGROUND = '#f8fafc';

/** Astro's output directory (astro.config.mjs keeps the default). */
const DIST = fileURLToPath(new URL('./dist/', import.meta.url));

/**
 * The build's commit, which every page carries for analytics (`appVersion` in
 * src/components/PostHog.astro, PostHog's `app_version`). Change both together.
 */
const APP_VERSION = /\bappVersion = "[^"]*"/g;

/**
 * Precache entries for the pages (`index.html`, `help/index.html`), with a revision that leaves out
 * the commit: every page names it, so its bytes change on every deploy, and a revision taken from
 * them would make every installed copy download `/` and `/help/` again (and update the service
 * worker) after a deploy that changed nothing in them, such as a CI or Worker change. With it left
 * out, such a deploy leaves `sw.js` byte for byte as it was, so nothing is downloaded. A precached
 * page then keeps the commit it was first fetched with: the last build whose page differed.
 *
 * This replaces @vite-pwa/astro's own transform (it adds one only when none is given), so it also
 * does that one's job for these pages: `index.html` -> `/`, `help/index.html` -> `help/`.
 * @param {{ url: string, revision: string | null, size: number }[]} entries
 */
const pageEntries = async (entries) => ({
  manifest: entries.map((entry) => {
    if (!entry.url.endsWith('index.html')) return entry;
    const html = readFileSync(`${DIST}${entry.url}`, 'utf8').replace(
      APP_VERSION,
      'appVersion = ""',
    );
    return {
      ...entry,
      url: entry.url === 'index.html' ? '/' : entry.url.slice(0, -'index.html'.length),
      revision: createHash('sha256').update(html).digest('hex').slice(0, 32),
    };
  }),
  warnings: [],
});

/** @type {NonNullable<Parameters<typeof import('@vite-pwa/astro').AstroPWAIntegration>[0]>} */
export const pwaOptions = {
  // The app decides when a new build takes over (src/lib/pwa.ts): at start, or without asking when
  // that loses nothing, else when the user clicks "Reload" in a toast. Always with a reload.
  registerType: 'prompt',
  // The island registers the SW itself (src/hooks/usePwa.ts), so no registerSW.js is emitted.
  injectRegister: false,
  // The <link rel="manifest"> is written by hand in layouts/Base.astro.
  includeManifestIcons: false,
  manifest: {
    id: '/',
    name: 'Room Planner',
    short_name: 'Room Planner',
    description:
      'Plan your room layout: set dimensions, add doors, windows and furniture, then drag, rotate and share. Works offline; your plans are saved on your device.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: THEME,
    background_color: BACKGROUND,
    lang: 'en',
    categories: ['productivity', 'design', 'lifestyle'],
    icons: [
      { src: '/pwa-64x64.png', sizes: '64x64', type: 'image/png', purpose: 'any' },
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/maskable-icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    screenshots: [
      {
        src: '/screenshots/wide.webp',
        sizes: '1280x800',
        type: 'image/webp',
        form_factor: 'wide',
        label: 'Arrange furniture to scale on a floor plan',
      },
      {
        src: '/screenshots/narrow.webp',
        sizes: '780x1688',
        type: 'image/webp',
        form_factor: 'narrow',
        label: 'The planner on a phone',
      },
    ],
  },
  generateSW: {
    // The app shell: the planner (`/`) and /help/, hashed JS/CSS, fonts, icons. Other pages (FAQ,
    // guides, privacy, agents) are not precached: every visitor downloaded all of them after each
    // deploy, which cost a Worker request each and phone data for pages few people open. They load
    // from the network like any page, and are kept once visited (runtimeCaching below). Also
    // excluded: social cards, store screenshots and source maps (only fetched by crawlers / the
    // installer / devtools).
    globPatterns: ['index.html', 'help/index.html', '**/*.{js,css,svg,png,ico,woff2}'],
    manifestTransforms: [pageEntries],
    globIgnores: [
      // Cloudflare redirects /404/ -> /404 and serves it with status 404, which fails precaching.
      '404.html',
      'og-image.png',
      'og/**',
      'screenshots/**',
      '**/*.map',
      'sitemap*.xml',
      'robots.txt',
    ],
    // `/` is precached. Navigations to `/` (with any query, e.g. legacy ?config= links) are answered
    // from it; /help/ is a precached page of its own; other pages go to the network (runtimeCaching
    // below keeps the ones visited); unknown paths go to the network (404).
    navigateFallback: '/',
    // Only `/` may fall back to the app shell (so unknown URLs still get the real 404 online);
    // the denylist is belt and braces for /help/, the MCP server (served by the Worker) and the
    // discovery files.
    navigateFallbackAllowlist: [/^\/(\?.*)?$/],
    navigateFallbackDenylist: [/^\/help\//, /^\/mcp/, /^\/api\//, /^\/\.well-known\//],
    // `/?config=...` (legacy share links) and tracking params must hit the precached `/`.
    ignoreURLParametersMatching: [/.*/],
    cleanupOutdatedCaches: true,
    clientsClaim: true,
    // skipWaiting is deliberately off: the page posts SKIP_WAITING (src/lib/pwa.ts, swStart.ts) and
    // reloads, so no page keeps running old code under a new worker (its lazy chunks would 404).
    skipWaiting: false,
    // The other pages (FAQ, guides, privacy, terms, support, agents) are kept as they are visited,
    // so a page opened once opens offline later. Only same-origin page navigations: never anything
    // cross-origin (PostHog requests are never intercepted or cached), the planner and /help/
    // (precached), /mcp*, /api/, /.well-known/, or a file (`*.md`, `llms*.txt`, `/openapi.json`,
    // `/sw.js`: pages end in `/`, files do not).
    // NetworkFirst costs nothing extra: online, the page comes from the one request the navigation
    // makes anyway (through the HTTP cache, which revalidates it with its ETag, a 304 when
    // unchanged); the copy here is only used offline or when that request takes over 3 s. Nothing
    // is fetched in the background.
    runtimeCaching: [
      {
        urlPattern: ({ request, url, sameOrigin }) =>
          sameOrigin &&
          request.mode === 'navigate' &&
          url.pathname.endsWith('/') &&
          url.pathname !== '/' &&
          url.pathname !== '/help/' &&
          !/^\/(mcp|api\/|\.well-known\/)/.test(url.pathname),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'pages',
          networkTimeoutSeconds: 3,
          expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
          plugins: [
            {
              // One copy per page, whatever the query (`?utm_source=...`).
              cacheKeyWillBeUsed: async ({ request }) => {
                const url = new URL(request.url);
                url.search = '';
                url.hash = '';
                return url.href;
              },
              // Only a page as a browser shows it: a 200 in HTML. The Worker answers Markdown to
              // `Accept: text/markdown` and to LLM crawlers (with `Vary: Accept`); that is never
              // kept, so a Markdown copy can never be served to a browser.
              cacheWillUpdate: async ({ response }) =>
                response.status === 200 &&
                (response.headers.get('content-type') ?? '').startsWith('text/html')
                  ? response
                  : null,
            },
          ],
        },
      },
    ],
  },
  devOptions: { enabled: false },
};
