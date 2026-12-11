import { describe, expect, it } from 'vitest';
import { pwaOptions } from '../../pwa-options.mjs';

// The service worker's one runtime route (pwa-options.mjs): the pages visited, kept for offline.
const route = pwaOptions.generateSW!.runtimeCaching![0]!;
const ORIGIN = 'https://room-planner.andrechek.com';

const matches = (href: string, mode: RequestMode = 'navigate') => {
  const url = new URL(href, ORIGIN);
  const match = route.urlPattern as (options: {
    url: URL;
    request: { mode: RequestMode };
    sameOrigin: boolean;
  }) => boolean;
  return match({ url, request: { mode }, sameOrigin: url.origin === ORIGIN });
};

interface Plugin {
  cacheKeyWillBeUsed: (o: { request: Request }) => Promise<string>;
  cacheWillUpdate: (o: { response: Response }) => Promise<Response | null>;
}
const plugin = route.options!.plugins![0] as unknown as Plugin;

describe('the service worker keeps visited pages for offline use', () => {
  it('takes navigations to the site’s other pages', () => {
    for (const path of [
      '/faq/',
      '/faq/?utm_source=chatgpt.com',
      '/agents/',
      '/privacy/',
      '/terms/',
      '/support/',
      '/guides/',
      '/guides/bedroom-layout/',
    ]) {
      expect(matches(path), path).toBe(true);
    }
  });

  it('leaves alone the precached pages, the MCP server, the API, discovery files and other files', () => {
    for (const path of [
      '/',
      '/?config=abc',
      '/help/',
      '/mcp',
      '/mcp/',
      '/mcp/server-card',
      '/api/',
      '/api/plan/',
      '/.well-known/mcp/',
      '/.well-known/mcp.json',
      '/.well-known/search',
      '/faq.md',
      '/guides/bedroom-layout.md',
      '/llms.txt',
      '/llms-full.txt',
      '/openapi.json',
      '/sw.js',
    ]) {
      expect(matches(path), path).toBe(false);
    }
  });

  it('never takes anything cross-origin (PostHog) or anything that is not a navigation', () => {
    expect(matches('https://us.i.posthog.com/e/')).toBe(false);
    expect(matches('https://us-assets.i.posthog.com/static/array.js', 'no-cors')).toBe(false);
    expect(matches('/faq/', 'cors')).toBe(false);
    expect(matches('/faq/', 'same-origin')).toBe(false);
  });

  it('keeps one copy per page, whatever the query', async () => {
    const request = new Request(`${ORIGIN}/faq/?utm_source=chatgpt.com#door-types`);
    await expect(plugin.cacheKeyWillBeUsed({ request })).resolves.toBe(`${ORIGIN}/faq/`);
  });

  it('keeps only a 200 in HTML: never the Markdown twin, an error or a redirect', async () => {
    const html = new Response('<!doctype html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    await expect(plugin.cacheWillUpdate({ response: html })).resolves.toBe(html);
    for (const response of [
      new Response('# FAQ', {
        headers: { 'content-type': 'text/markdown; charset=utf-8', vary: 'Accept' },
      }),
      new Response('<!doctype html>', { status: 404, headers: { 'content-type': 'text/html' } }),
      new Response('nope', { status: 500, headers: { 'content-type': 'text/html' } }),
      new Response('{}', { headers: { 'content-type': 'application/json' } }),
      new Response('<!doctype html>'),
    ]) {
      await expect(plugin.cacheWillUpdate({ response })).resolves.toBeNull();
    }
  });

  it('fetches nothing in the background: network first, with a short timeout and a bound', () => {
    expect(route.handler).toBe('NetworkFirst');
    expect(route.options).toMatchObject({
      cacheName: 'pages',
      networkTimeoutSeconds: 3,
      expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
    });
    expect(pwaOptions.generateSW!.runtimeCaching).toHaveLength(1);
  });
});
