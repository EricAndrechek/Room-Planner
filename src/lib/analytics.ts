/**
 * Typed facade over the PostHog web snippet (src/components/PostHog.astro), which stubs
 * `window.posthog` and queues calls until the SDK loads. When analytics is off (tests,
 * localhost, blocked) these are harmless no-ops.
 *
 * Something that worked reports counts and enums only: no plan content, no furniture or plan
 * names. Sharing, exporting and leaving a changed plan also report what the plan looks like in
 * counts and sizes (core/summary.ts, lib/insights.ts), and a link made or opened reports its id, a
 * hash that cannot be turned back into the plan, with lengths and the plan's format version
 * (core/share/linkId.ts). Every event on the planner page also carries the screen it was on
 * (`setPageProps`, set by hooks/useScreenState.ts): the open step and dialog, what kind of thing
 * is selected, how many rooms, pieces and warnings the plan has, and how recently this device
 * visited. Something that did not work also reports what failed, so it can be reproduced and fixed
 * (lib/diagnostics.ts): the text of a size entry that was rejected or adjusted, and a capped
 * sample of a link, pasted file, stored plan or export that failed. The privacy page says this in
 * general terms (src/pages/privacy.astro): change them together.
 */

export type AnalyticsEvent =
  | 'project_created'
  | 'project_opened'
  | 'project_renamed'
  | 'project_deleted'
  | 'furniture_added'
  | 'furniture_removed'
  | 'room_cleared'
  | 'door_added'
  | 'door_removed'
  | 'window_added'
  | 'window_removed'
  | 'share_dialog_opened'
  | 'share_link_opened'
  | 'share_link_failed'
  | 'handoff_copy'
  | 'handoff_share'
  | 'handoff_email'
  | 'handoff_qr_shown'
  | 'export_json'
  | 'export_png'
  | 'export_pdf'
  | 'export_print'
  | 'import_json'
  | 'import_failed'
  | 'export_failed'
  | 'units_changed'
  | 'units_adopted'
  | 'mode_changed'
  | 'room_size_opened'
  | 'item_moved'
  | 'item_rotated'
  | 'item_shape_changed'
  | 'piece_set_aside'
  | 'piece_placed'
  | 'piece_duplicated'
  | 'room_added'
  | 'room_removed'
  | 'room_moved'
  | 'room_renamed'
  | 'room_duplicated'
  | 'opening_moved'
  | 'dimension_rejected'
  | 'dimension_confirm'
  | 'dimension_adjusted'
  | 'room_resized'
  | 'room_shape_changed'
  | 'room_corner_added'
  | 'room_corner_removed'
  | 'pieces_moved_inside'
  | 'snap_toggled'
  | 'sheet_resized'
  | 'undo'
  | 'redo'
  | 'pwa_install_prompted'
  | 'pwa_installed'
  | 'app_update_applied'
  | 'storage_persist_result'
  | 'storage_load_failed'
  | 'storage_write_failed'
  | 'webmcp_available'
  | 'webmcp_tool_called'
  | 'translation_detected'
  | 'warning_explained'
  | 'warning_fixed'
  | 'plan_snapshot';

export type AnalyticsProps = Record<string, string | number | boolean | null | undefined>;

export interface ErrorContext {
  /** Where the error was caught, e.g. `error_boundary`, `share_link`. */
  source?: string;
  [key: string]: unknown;
}

const OPT_OUT_KEY = 'rp:analytics-optout';

const ph = (fn: (p: NonNullable<Window['posthog']>) => void): void => {
  try {
    if (window.posthog) fn(window.posthog);
  } catch {
    /* analytics must never break the app */
  }
};

/** Whether this visitor turned analytics off on this device (help page toggle). */
export function isAnalyticsOptedOut(): boolean {
  try {
    return window.localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

const SIGNAL_ON = new Set(['1', 'yes']);

/**
 * Whether this page sends analytics at all: the snippet started PostHog (not under automation or on
 * localhost), it was not turned off on the help page, and there is no Do Not Track or Global
 * Privacy Control signal (the snippet sets `respect_dnt`). When it does not, nothing is stored for
 * analytics either (the links made here, the day of the last visit, the snapshots sent).
 */
export function analyticsAllowed(): boolean {
  if (isAnalyticsOptedOut()) return false;
  try {
    if (!window.rpAnalyticsOn) return false;
    const nav = navigator as Navigator & { msDoNotTrack?: string; globalPrivacyControl?: boolean };
    const dnt = [nav.doNotTrack, nav.msDoNotTrack, (window as { doNotTrack?: string }).doNotTrack];
    return (
      !dnt.some((v) => SIGNAL_ON.has(String(v).toLowerCase())) && nav.globalPrivacyControl !== true
    );
  } catch {
    return false;
  }
}

/** Tracked edit actions: the events that change the plan, which `plan_snapshot` counts (`edits`). */
const EDIT_EVENTS: ReadonlySet<AnalyticsEvent> = new Set<AnalyticsEvent>([
  'furniture_added',
  'furniture_removed',
  'room_cleared',
  'door_added',
  'door_removed',
  'window_added',
  'window_removed',
  'item_moved',
  'item_rotated',
  'item_shape_changed',
  'piece_set_aside',
  'piece_placed',
  'piece_duplicated',
  'room_added',
  'room_removed',
  'room_moved',
  'room_renamed',
  'room_duplicated',
  'opening_moved',
  'room_resized',
  'room_shape_changed',
  'room_corner_added',
  'room_corner_removed',
  'pieces_moved_inside',
  'warning_fixed',
  'undo',
  'redo',
]);
let edits = 0;

/** How many tracked edit actions (EDIT_EVENTS) this page has recorded so far. */
export const editCount = (): number => edits;

/** Record a product event. */
export function track(event: AnalyticsEvent, props?: AnalyticsProps): void {
  if (EDIT_EVENTS.has(event)) edits++;
  ph((p) => p.capture(event, props));
}

/**
 * Record an event while the page is being hidden or closed: sent at once as a beacon, which the
 * browser delivers after the page is gone.
 */
export function trackOnHide(event: AnalyticsEvent, props?: AnalyticsProps): void {
  ph((p) => p.capture(event, props, { transport: 'sendBeacon', send_instantly: true }));
}

/**
 * Set properties that every later event on this page carries besides its own (which win): the
 * snippet's `before_send` (components/PostHog.astro) merges them in. Kept in this page's memory
 * only, never in PostHog's storage, so they cannot reach another page or a page that Back restores.
 * Counts and enums, never names; null or undefined removes one.
 */
export function setPageProps(props: AnalyticsProps): void {
  try {
    const page = (window.rpPageProps ??= {});
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined) delete page[key];
      else page[key] = value;
    }
  } catch {
    /* analytics must never break the app */
  }
}

/** PostHog's session id, once the SDK has loaded. */
export function analyticsSessionId(): string | undefined {
  try {
    return window.posthog?.get_session_id?.() || undefined;
  } catch {
    return undefined;
  }
}

/** Report an unexpected error. */
export function captureError(error: unknown, context?: ErrorContext): void {
  ph((p) => p.captureException(error, context));
}

/** Turn analytics off/on for this device. Persists, and applies to a running SDK. */
export function setAnalyticsEnabled(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.removeItem(OPT_OUT_KEY);
    else window.localStorage.setItem(OPT_OUT_KEY, '1');
  } catch {
    /* storage unavailable */
  }
  ph((p) => (enabled ? p.opt_in_capturing() : p.opt_out_capturing()));
}
