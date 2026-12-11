/** The PostHog web snippet (src/components/PostHog.astro) installs `window.posthog`. */
interface Window {
  posthog?: {
    capture(
      event: string,
      props?: Record<string, unknown>,
      options?: { transport?: 'XHR' | 'fetch' | 'sendBeacon'; send_instantly?: boolean },
    ): void;
    /** The loaded SDK only (the snippet's stub does not have it). */
    get_session_id?(): string;
    captureException(error: unknown, props?: Record<string, unknown>): void;
    opt_in_capturing(): void;
    opt_out_capturing(): void;
  };
  /**
   * What every event on this page carries besides its own properties, in this page's memory only:
   * set by the snippet and by `setPageProps` (src/lib/analytics.ts), merged in by `before_send`.
   */
  rpPageProps?: Record<string, string | number | boolean>;
  /** The snippet started PostHog on this page (not under automation or on localhost). */
  rpAnalyticsOn?: boolean;
}
