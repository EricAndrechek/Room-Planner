/**
 * What the planner's analytics say about plans and their links (src/lib/analytics.ts): the plan in
 * counts and sizes (core/summary.ts), a link's id with its lengths and the plan's format version
 * (core/share/linkId.ts), whether a link opened here was made here, when `plan_snapshot` is sent,
 * and the screen state every event carries (hooks/useScreenState.ts): warnings by kind and how
 * recently this device visited. Never a name, a label or the link. None of it may break the app:
 * a failure here gives an event fewer properties, never an error.
 * The privacy page says this in general terms (src/pages/privacy.astro): change them together.
 *
 * Storage is passed in, so this is unit tested without a browser.
 */
import type { ItemWarning } from '../core/geometry';
import { linkRef, planLinkFacts, type LinkRef, type PlanLinkFacts } from '../core/share/linkId';
import { planSummary } from '../core/summary';
import type { Plan, UnitSystem } from '../types';
import type { AnalyticsProps } from './analytics';
import { blankPlan, starterPlan } from './plans';
import type { StorageLike } from './storage';

/** The plans the planner starts with: the sample room and the blank one. */
const STARTING: readonly Plan[] = [starterPlan(), blankPlan()];

/**
 * The plan in counts and sizes, for an event: rooms, doors, windows, pieces placed and set aside,
 * floor area, the largest room's size, the display units, whether it is still a starting plan,
 * how long its name is and how many plans are saved on this device. Empty if it cannot be worked
 * out.
 */
export const planProps = (
  plan: Plan,
  { projects, unitSystem }: { projects?: number; unitSystem?: UnitSystem } = {},
): AnalyticsProps => {
  try {
    const shown = unitSystem ? { ...plan, settings: { ...plan.settings, unitSystem } } : plan;
    return { ...planSummary(shown, { starting: STARTING, projects }) };
  } catch {
    return {};
  }
};

/** `planLinkFacts`, or nothing if it cannot be worked out (analytics never breaks the app). */
export const safeLinkFacts = (plan: Plan, data?: unknown): Partial<PlanLinkFacts> => {
  try {
    return planLinkFacts(plan, data);
  } catch {
    return {};
  }
};

/** What an event says about a link: its id, form and lengths, and its plan's (never content). */
export type LinkProps = LinkRef & PlanLinkFacts;

/**
 * A link's id, form and lengths, for an event, and with `plan` (the plan it holds) the plan's
 * compact JSON length, format version (from `data`, the document read from the link, if any) and
 * name length. Empty when it holds no plan, Web Crypto is missing or anything fails; never rejects.
 */
export const linkProps = async (
  href: string,
  plan?: Plan,
  data?: unknown,
): Promise<Partial<LinkProps>> => {
  try {
    const ref = await linkRef(href);
    if (!ref) return {};
    return plan ? { ...ref, ...safeLinkFacts(plan, data) } : ref;
  } catch {
    return {};
  }
};

// --- Links made here ---------------------------------------------------------------------------

/** The ids of the last links the Share dialog made on this device (only ids, never the link). */
export const CREATED_LINKS_KEY = 'rp:created-links';
export const MAX_CREATED_LINKS = 50;

const readIds = (storage: StorageLike, key: string): string[] => {
  try {
    const v: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** Remember that this device made the link with id `id` (the newest 50 are kept). */
export function rememberCreatedLink(id: string, storage: StorageLike): void {
  try {
    const ids = [...readIds(storage, CREATED_LINKS_KEY).filter((x) => x !== id), id];
    storage.setItem(CREATED_LINKS_KEY, JSON.stringify(ids.slice(-MAX_CREATED_LINKS)));
  } catch {
    /* storage full or unavailable: the next open is counted as someone else's */
  }
}

/** Whether this device made the link with id `id`. */
export const isOwnLink = (id: string, storage: StorageLike): boolean =>
  readIds(storage, CREATED_LINKS_KEY).includes(id);

// --- plan_snapshot -----------------------------------------------------------------------------

/** The `plan_snapshot`s sent in the current analytics session (session storage). */
export const SNAPSHOTS_KEY = 'rp:plan-snapshots';
/** At most this many `plan_snapshot`s per analytics session. */
export const MAX_SNAPSHOTS = 5;

/** A short hash of a plan's content (32-bit FNV-1a), to tell whether it changed. */
export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/**
 * Whether to send a `plan_snapshot` of `project`, whose content now hashes to `hash`, in analytics
 * session `session`: when it differs from the last snapshot of it sent in this session (or, before
 * any, from `base`: the plan as it was opened), and fewer than MAX_SNAPSHOTS were sent in it. Marks
 * it sent when it should be. So the last snapshot of a plan in a session is the latest state it
 * was left in. A new session starts again.
 */
export function claimSnapshot(
  session: string,
  project: string,
  hash: string,
  storage: StorageLike,
  { base }: { base?: string } = {},
): boolean {
  let n = 0;
  let sent: Record<string, string> = {};
  try {
    const v = JSON.parse(storage.getItem(SNAPSHOTS_KEY) ?? 'null') as {
      s?: unknown;
      n?: unknown;
      p?: unknown;
    } | null;
    if (v && v.s === session && typeof v.n === 'number' && v.p && typeof v.p === 'object') {
      n = v.n;
      sent = v.p as Record<string, string>;
    }
  } catch {
    /* unreadable: start again */
  }
  if (n >= MAX_SNAPSHOTS || hash === (sent[project] ?? base)) return false;
  try {
    storage.setItem(
      SNAPSHOTS_KEY,
      JSON.stringify({ s: session, n: n + 1, p: { ...sent, [project]: hash } }),
    );
  } catch {
    /* unavailable: the hook's own memory storage still holds it (usePlanSnapshot) */
  }
  return true;
}

// --- Screen state (the page's own properties, hooks/useScreenState.ts) --------------------------

export interface WarningCounts {
  /** Pieces with at least one warning badge. */
  warnings_open: number;
  warnings_outside: number;
  warnings_overlap: number;
  warnings_door: number;
  warnings_doorway: number;
}

/**
 * The warning badges on the plan, by kind, as the badges show them (WarningPopover's
 * `warningIssues`: a piece in a door's swing is not also counted as standing in its doorway).
 */
export function warningCounts(warnings: ReadonlyMap<string, ItemWarning>): WarningCounts {
  const counts: WarningCounts = {
    warnings_open: 0,
    warnings_outside: 0,
    warnings_overlap: 0,
    warnings_door: 0,
    warnings_doorway: 0,
  };
  for (const w of warnings.values()) {
    const door = !!w.blocksDoor;
    const doorway = !door && !!w.blocksDoorway;
    if (w.outOfBounds) counts.warnings_outside++;
    if (w.collision) counts.warnings_overlap++;
    if (door) counts.warnings_door++;
    if (doorway) counts.warnings_doorway++;
    if (w.outOfBounds || w.collision || door || doorway) counts.warnings_open++;
  }
  return counts;
}

/** The day this device last opened the planner (a day number, never a time of day). */
export const LAST_VISIT_KEY = 'rp:last-visit';

/** `now`'s calendar day where the visitor is, as whole days since 1970-01-01. */
const localDay = (now: Date): number =>
  Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);

/**
 * Whether this is the first visit on this device (nothing stored at start-up, and no earlier visit
 * day), and how many days ago the planner was last opened here (null: never, or storage was
 * cleared). Records today as the last visit.
 */
export function visitProps(
  storage: StorageLike,
  { firstVisit, now = new Date() }: { firstVisit: boolean; now?: Date },
): { first_visit: boolean; days_since_last_visit: number | null } {
  const today = localDay(now);
  let last: number | null = null;
  try {
    const raw = storage.getItem(LAST_VISIT_KEY);
    const day = raw === null ? NaN : Number(raw);
    if (Number.isInteger(day)) last = day;
  } catch {
    /* unreadable: as if never visited */
  }
  if (last !== today) {
    try {
      storage.setItem(LAST_VISIT_KEY, String(today));
    } catch {
      /* storage full or unavailable: the next visit counts from the last day stored */
    }
  }
  return {
    first_visit: firstVisit && last === null,
    days_since_last_visit: last === null ? null : Math.max(0, today - last),
  };
}
