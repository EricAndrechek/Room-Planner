/**
 * Samples of input that failed (analytics): the caps hold, a cut never leaves half a character
 * pair, and a value keeps its type (`"12"` is not `12`).
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_SAMPLE,
  MAX_VALUE,
  clip,
  errorProps,
  firstIssue,
  jsonSample,
  rawSample,
  valueAt,
} from './sample';

describe('clip', () => {
  it('cuts to the limit and leaves shorter text alone', () => {
    expect(clip('abcdef', 4)).toBe('abcd');
    expect(clip('abc', 4)).toBe('abc');
    expect(clip('', 4)).toBe('');
  });

  it('never leaves half of an emoji at the cut', () => {
    const text = `ab${'🛋️'}cd`;
    const cut = clip(text, 3);
    expect(cut).toBe('ab');
    // What is sent must be valid text: no lone half of a pair.
    expect(cut.isWellFormed()).toBe(true);
    expect(clip(text, 4).isWellFormed()).toBe(true);
  });
});

describe('jsonSample and rawSample', () => {
  it('a value as JSON, with its type', () => {
    expect(jsonSample('wide')).toBe('"wide"');
    expect(jsonSample('12')).toBe('"12"');
    expect(jsonSample(12)).toBe('12');
    expect(jsonSample(null)).toBe('null');
    expect(jsonSample(undefined)).toBe('undefined');
    expect(jsonSample({ x: 1, label: 'Sofá 🛋️' })).toBe('{"x":1,"label":"Sofá 🛋️"}');
  });

  it('is cut to the cap, and never throws', () => {
    expect(jsonSample('x'.repeat(500))).toHaveLength(MAX_VALUE);
    expect(jsonSample({ a: 'y'.repeat(5000) }, MAX_SAMPLE)).toHaveLength(MAX_SAMPLE);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(jsonSample(loop)).toBe('[object Object]');
    expect(jsonSample(10n)).toBe('10');
  });

  it('raw input: text as it is, anything else as JSON, cut to 2,000 characters', () => {
    expect(rawSample('https://example.com/#s=AAAA')).toBe('https://example.com/#s=AAAA');
    expect(rawSample({ plan: { version: 4 } })).toBe('{"plan":{"version":4}}');
    expect(rawSample('z'.repeat(9000))).toHaveLength(MAX_SAMPLE);
    expect(rawSample({ plan: 'z'.repeat(9000) })).toHaveLength(MAX_SAMPLE);
  });
});

describe('valueAt and firstIssue', () => {
  const doc = { rooms: [{ outline: [{ x: 0, y: '3' }] }], items: [{ width: 'wide' }] };

  it('reads the value at a path, or undefined when the path leaves the document', () => {
    expect(valueAt(doc, ['items', 0, 'width'])).toBe('wide');
    expect(valueAt(doc, ['rooms', 0, 'outline', 0, 'y'])).toBe('3');
    expect(valueAt(doc, ['rooms', 3, 'outline'])).toBeUndefined();
    expect(valueAt(doc, ['items', 0, 'width', 'deeper'])).toBeUndefined();
    expect(valueAt('text', ['length'])).toBeUndefined();
  });

  it('the first failing field: its path, code, message and the value received', () => {
    expect(
      firstIssue(
        [
          { path: ['items', 0, 'width'], message: 'Invalid input', code: 'invalid_type' },
          { path: ['rooms', 0, 'outline'], message: 'Too small', code: 'too_small' },
        ],
        doc,
      ),
    ).toEqual({
      error_path: 'items.0.width',
      error_code: 'invalid_type',
      error_message: 'Invalid input',
      error_value: '"wide"',
    });
    expect(firstIssue([], doc)).toEqual({});
    const long = firstIssue([{ path: ['items'], message: 'm'.repeat(900) }], {
      items: 'v'.repeat(900),
    });
    expect(long.error_code).toBe('integrity');
    expect(long.error_message).toHaveLength(MAX_VALUE);
    expect(long.error_value).toHaveLength(MAX_VALUE);
  });

  it('an error as a name and a capped message', () => {
    expect(errorProps(new RangeError('too big'))).toEqual({
      error_name: 'RangeError',
      error_message: 'too big',
    });
    expect(errorProps('plain')).toEqual({ error_name: 'string', error_message: 'plain' });
    expect(errorProps(new Error('e'.repeat(900))).error_message).toHaveLength(MAX_VALUE);
  });
});
