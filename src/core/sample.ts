/**
 * Samples of input that failed, for analytics: enough of what was received to reproduce the
 * failure, cut to a fixed size. Built on failure paths only, never for something that worked
 * (the privacy page says exactly this: src/pages/privacy.astro).
 *
 * Pure: no DOM, no Worker APIs. The planner (src/lib/diagnostics.ts) and the Worker
 * (worker/input.ts, worker/tools.ts) both use it.
 */
import type { LoadIssue } from './load';

/** A typed size. */
export const MAX_TEXT = 40;
/** One received value, or an error message. */
export const MAX_VALUE = 120;
/** A link, a file or a tool call's input. */
export const MAX_SAMPLE = 2000;
/** Received values per event. */
export const MAX_VALUES = 5;

/**
 * `text` cut to `max` characters. A cut never leaves half of a character pair (an emoji): a lone
 * half is not valid text, and an event carrying one can be refused whole.
 */
export const clip = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
};

/** A value as JSON, cut to `max` characters (`"12"` and `12` stay apart). Never throws. */
export const jsonSample = (value: unknown, max: number = MAX_VALUE): string => {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    /* circular, or a BigInt: described below */
  }
  return clip(text ?? String(value), max);
};

/** Input as it was received, cut to `max` characters: text as it is, anything else as JSON. */
export const rawSample = (input: unknown, max: number = MAX_SAMPLE): string =>
  typeof input === 'string' ? clip(input, max) : jsonSample(input, max);

/** The value at `path` in `doc` (undefined when the path leaves the document). */
export const valueAt = (doc: unknown, path: readonly (string | number)[]): unknown => {
  let v: unknown = doc;
  for (const key of path) {
    if (typeof v !== 'object' || v === null) return undefined;
    v = (v as Record<string | number, unknown>)[key];
  }
  return v;
};

/** An error as two short properties (`error_name`, `error_message`). */
export const errorProps = (error: unknown): { error_name: string; error_message: string } => ({
  error_name: error instanceof Error ? error.name : typeof error,
  error_message: clip(error instanceof Error ? error.message : String(error), MAX_VALUE),
});

/**
 * The first problem of a document that did not load: where it is, its code and message, and the
 * value received there. Empty when there are no issues.
 */
export const firstIssue = (
  issues: readonly LoadIssue[],
  doc: unknown,
): { error_path?: string; error_code?: string; error_message?: string; error_value?: string } => {
  const issue = issues[0];
  if (!issue) return {};
  return {
    error_path: clip(issue.path.join('.'), 80),
    error_code: issue.code ?? 'integrity',
    error_message: clip(issue.message, MAX_VALUE),
    error_value: jsonSample(valueAt(doc, issue.path)),
  };
};
