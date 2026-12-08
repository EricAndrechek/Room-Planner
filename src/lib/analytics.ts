/**
 * Typed facade over the PostHog web snippet (src/components/PostHog.astro), which stubs
 * `window.posthog` and queues calls until the SDK loads. When analytics is off (tests,
 * localhost, blocked) these are harmless no-ops.
 *
 * Something that worked reports counts and enums only: no plan content, no furniture or plan
 * names. Something that did not work also reports what failed, so it can be reproduced and fixed
 * (lib/diagnostics.ts): the text of a size entry that was rejected or adjusted, and a capped sample
 * of a link, pasted file, stored plan or export that failed. The privacy page says exactly this
 * (src/pages/privacy.astro): change them together.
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
  | 'share_link_created'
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
  | 'warning_fixed';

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

/** Record a product event. */
export function track(event: AnalyticsEvent, props?: AnalyticsProps): void {
  ph((p) => p.capture(event, props));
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
