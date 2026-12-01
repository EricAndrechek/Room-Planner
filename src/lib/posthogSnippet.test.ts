/**
 * The PostHog snippet's `before_send` (src/components/PostHog.astro, an inline script, so it is read
 * out of the file here) and the capture options every page gets.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../components/PostHog.astro', import.meta.url), 'utf8');
const body = /\/\/ dropNoise:start([\s\S]*?)\/\/ dropNoise:end/.exec(source)?.[1] ?? '';
type Event = { event: string; properties?: Record<string, unknown> } | null;
const dropNoise = new Function(`${body}; return dropNoise;`)() as (e: Event) => Event;

const exception = (value: string, frames: unknown[] = []) => ({
  event: '$exception',
  properties: { $exception_list: [{ type: 'Error', value, stacktrace: { frames } }] },
});

describe('the PostHog snippet', () => {
  it('drops "Script error." with no stack (another origin\'s script failing)', () => {
    expect(dropNoise(exception('Script error.'))).toBeNull();
    expect(
      dropNoise({ event: '$exception', properties: { $exception_message: 'Script error.' } }),
    ).toBeNull();
  });

  it('keeps every other event and exception', () => {
    const withStack = exception('Script error.', [{ filename: 'app.js', lineno: 1 }]);
    expect(dropNoise(withStack)).toBe(withStack);
    const real = exception("Failed to execute 'removeChild' on 'Node'");
    expect(dropNoise(real)).toBe(real);
    const click = { event: '$dead_click', properties: { $el_text: 'Script error.' } };
    expect(dropNoise(click)).toBe(click);
    expect(dropNoise(null)).toBeNull();
  });

  it('captures dead and rage clicks, with the filter installed', () => {
    expect(source).toMatch(/capture_dead_clicks: true/);
    expect(source).toMatch(/rageclick: true/);
    expect(source).toMatch(/before_send: dropNoise/);
  });
});
