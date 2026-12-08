/**
 * What the planner reports when something does not work, so it can be reproduced and fixed: the
 * text of a size entry that was rejected or adjusted, and a capped sample of a link, a pasted
 * file, a stored plan or an export that failed (src/core/sample.ts has the caps). Nothing here is
 * sent for something that worked. The privacy page describes exactly this
 * (src/pages/privacy.astro): change them together.
 *
 * Pure (no React, no `window`), so it is unit tested.
 */
import type { LoadIssue } from '../core/load';
import { MAX_SAMPLE, MAX_TEXT, clip, errorProps, firstIssue, rawSample } from '../core/sample';
import { feetToDisplay, inputShape, roundNum } from '../core/units';
import type { UnitSystem } from '../types';
import type { AnalyticsProps } from './analytics';

// --- Size entries ------------------------------------------------------------------------------

/** Why a typed size was not used as typed. */
export type SizeReason = 'min' | 'max' | 'invalid' | 'pair';

export interface SizeEntry {
  /** The field's stable name (`room-width`, `item-depth`, `door-width`...), never its label. */
  field: string;
  /** What was typed. */
  text: string;
  unitSystem: UnitSystem;
  /** The size it was read as, in feet, when it was read. */
  feet?: number;
  reason?: SizeReason;
  /** The field's limits in feet: the one that was hit is reported for `min` and `max`. */
  min?: number;
  max?: number;
}

/**
 * A size entry for analytics: which field, what was typed (trimmed, at most 40 characters) and its
 * shape (digits as 9, which dashboards group by), the size it was read as, and for an entry out of
 * range the limit it hit, in feet and as the field shows it.
 */
export const sizeEntryProps = ({
  field,
  text,
  unitSystem,
  feet,
  reason,
  min,
  max,
}: SizeEntry): AnalyticsProps => {
  const limit = reason === 'min' ? min : reason === 'max' ? max : undefined;
  return {
    field,
    units: unitSystem,
    shape: inputShape(text),
    text: clip(text.trim(), MAX_TEXT),
    ...(reason ? { reason } : {}),
    ...(feet !== undefined && Number.isFinite(feet) ? { value_ft: roundNum(feet, 4) } : {}),
    ...(limit !== undefined
      ? { limit_ft: roundNum(limit, 4), limit: feetToDisplay(limit, unitSystem) }
      : {}),
  };
};

// --- Plans that did not open ---------------------------------------------------------------------

/** Why a document was not opened (lib/boot.ts `readSharedPlan`, lib/storage.ts). */
export type ReadFailure =
  | { problem: 'newer'; version: number }
  | { problem: 'unsupported'; why?: string[] }
  | { problem: 'invalid'; issues?: LoadIssue[] };

/** Why, as properties: the version, or the first failing field and the value received there. */
export const readFailureProps = (failure: ReadFailure, doc: unknown): AnalyticsProps => {
  if (failure.problem === 'newer') return { problem: 'newer', version: failure.version };
  if (failure.problem === 'unsupported') {
    return { problem: 'unsupported', error_message: clip((failure.why ?? []).join('; '), 120) };
  }
  return { problem: 'invalid', ...firstIssue(failure.issues ?? [], doc) };
};

/**
 * The part of a link that holds a plan (its query and fragment), cut to 2,000 characters, with
 * the whole link's length.
 */
export const linkSample = (href: string): { link_length: number; link_sample: string } => {
  let part = href;
  try {
    const url = new URL(href);
    part = url.search + url.hash;
  } catch {
    /* not a URL: the text as it is */
  }
  return { link_length: href.length, link_sample: clip(part, MAX_SAMPLE) };
};

/**
 * Text someone pasted into an import box that could not be read. An import box takes any paste, so
 * a wrong clipboard (a password, a message) can land there: the sample is sent only when the text
 * looks like a plan (JSON) or a link; otherwise only its length, with `sample_withheld`.
 */
export const pastedSample = (
  text: string,
): { length: number; sample: string } | { length: number; sample_withheld: true } =>
  /^\s*(?:[{[]|https?:\/\/|[#?](?:s|j|p|plan|config)=)/i.test(text)
    ? textSample(text)
    : { length: text.length, sample_withheld: true };

/** Text that was pasted or stored and could not be read: its length and first 2,000 characters. */
export const textSample = (text: string): { length: number; sample: string } => ({
  length: text.length,
  sample: clip(text, MAX_SAMPLE),
});

/** An export, a link or a copy that failed: what was being made, the error, and the plan. */
export const exportFailureProps = (
  action: string,
  error: unknown,
  plan?: unknown,
): AnalyticsProps => ({
  action,
  ...errorProps(error),
  ...(plan === undefined ? {} : { plan_sample: rawSample(plan) }),
});

export { errorProps };
