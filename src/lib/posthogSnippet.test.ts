/**
 * The PostHog snippet's `before_send` (src/components/PostHog.astro, an inline script, so it is read
 * out of the file here), the capture options every page gets, and what session replays mask: the
 * planner's fields are shown, a field that takes contact details is not.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

  it('replays show what is typed, except in fields for contact details', () => {
    expect(source).toMatch(/maskAllInputs: false/);
    // Masked by the input's type, whatever page it is on.
    expect(source).toMatch(/maskInputOptions: \{ password: true, email: true, tel: true \}/);
  });
});

// --- Fields that take contact details stay masked in replays --------------------------------------

/** Every `<input>`, `<textarea>` and `<select>` opening tag in a source file (JSX or Astro). */
const fieldTags = (text: string): string[] => {
  const tags: string[] = [];
  const open = /<(input|textarea|select)\b/g;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    // To the tag's own `>`: one inside `{...}` (an arrow function) or a string is not it.
    let depth = 0;
    let quote = '';
    let end = m.index;
    for (; end < text.length; end++) {
      const c = text[end]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0 && text[end - 1] !== '=') break;
    }
    tags.push(text.slice(m.index, end + 1));
  }
  return tags;
};

/** A field that takes an email address, a phone number, a postal address or a person's name. */
const CONTACT =
  /type=["'{]*["'`]?(email|tel|password)\b|inputMode=["'{]*["'`]?(email|tel)\b|autoComplete=["'{]*["'`]?[^"'`}]*\b(email|tel|name|given-name|family-name|street-address|address-line\d|postal-code|cc-[a-z-]+)\b|\b(name|id)=["'{]*["'`]?[^"'`}]*(e-?mail|phone|contact|address)/i;
const MASKED = /\bph-no-capture\b/;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx|astro)$/.test(name) ? [path] : [];
  });

describe('session replay masking', () => {
  it('finds fields and tells a contact field from a planner field', () => {
    const jsx = `
      <input id="plan-name" value={name} onChange={(e) => set(e.target.value)} className="a" />
      <input type="email" autoComplete="email" onChange={(e) => (x > 1 ? a : b)} />
      <textarea id="import-json" className="ph-no-capture" />
      <input name="phone" className="w-full ph-no-capture" />`;
    const tags = fieldTags(jsx);
    expect(tags).toHaveLength(4);
    expect(tags.map((t) => CONTACT.test(t))).toEqual([false, true, false, true]);
    expect(tags.map((t) => MASKED.test(t))).toEqual([false, false, true, true]);
  });

  it('every field that takes contact details carries ph-no-capture', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const fields = sources(root).flatMap((file) =>
      fieldTags(readFileSync(file, 'utf8')).map((tag) => ({ file: file.slice(root.length), tag })),
    );
    // The planner's own fields are found (sizes, names, the import boxes)...
    expect(fields.length).toBeGreaterThan(10);
    // ...and a field for an email address, a phone number or the like is never left readable.
    // (Today there is none: "Email it to me" is a mailto: link, typed into the user's mail app.)
    const exposed = fields.filter((f) => CONTACT.test(f.tag) && !MASKED.test(f.tag));
    expect(exposed).toEqual([]);
  });
});
