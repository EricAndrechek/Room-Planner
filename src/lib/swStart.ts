/**
 * Cold start on the newest build. A service worker that installed while the app was open waits
 * until every tab of the old one has gone; an installed app (above all on a phone, where the OS
 * keeps it alive) may never get there, and stays on an old build for weeks. So before the planner
 * mounts, and so before any edit, a waiting worker is told to take over and the page reloads once
 * onto it. Everything autosaves, and nothing has been edited yet, so nothing is lost.
 *
 * Updates found later in a session are applied without asking only when that loses nothing
 * (`quietUpdate` below, used by pwa.ts); otherwise the "Update available" toast offers them.
 *
 * No workbox-window here: the generated worker answers `{type: 'SKIP_WAITING'}` itself
 * (Workbox `generateSW` with `skipWaiting: false`), and this module is loaded on every visit.
 */

/** Set (to a time) just before an update reload, so a worker that will not activate cannot loop us. */
export const RELOAD_KEY = 'room-planner-sw-start-reload';
/** How long a reload guard holds: a second reload within this is not attempted. */
const GUARD_MS = 60_000;

type Session = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The reload guard, per tab (sessionStorage): whether an update reload may start now. False when
 * one started in the last minute, and when storage is blocked (the guard could not be kept, so no
 * reload without asking at all).
 */
export function mayReload(session: Session | null | undefined, now = Date.now()): boolean {
  if (!session) return false;
  try {
    const last = Number(session.getItem(RELOAD_KEY) ?? 0);
    return !(last && now - last < GUARD_MS);
  } catch {
    return false;
  }
}

/** Record that an update reload is starting (see `mayReload`). False when it could not be kept. */
export function markReload(session: Session | null | undefined, now = Date.now()): boolean {
  try {
    session?.setItem(RELOAD_KEY, String(now));
    return !!session;
  } catch {
    return false;
  }
}

export interface QuietUpdateState {
  /** The tab is in the background (`document.visibilityState === 'hidden'`). */
  hidden: boolean;
  /** No input at all since the page loaded. */
  untouched: boolean;
  /** No input (press, key, wheel, pointer move) for a few seconds (pwa.ts `IDLE_MS`). */
  idle: boolean;
  /** The planner says a reload would lose nothing (Planner.tsx: no undo/redo, all saved). */
  nothingToLose: boolean;
  /** A dialog is open, a text field has focus or a pointer is pressed (pwa.ts `pageBusy`). */
  busy: boolean;
  /** The reload guard allows a reload (`mayReload`). */
  mayReload: boolean;
}

/**
 * Whether a waiting update may be applied (with its reload) now, without asking, and how:
 * `hidden` when the tab is in the background; in a visible tab once there has been no input for a
 * few seconds, `load` if there was none since the page loaded, else `idle`. Null when it must
 * wait: something would be lost, or the user is busy, or a reload was just tried.
 */
export function quietUpdate(s: QuietUpdateState): 'load' | 'idle' | 'hidden' | null {
  if (!s.nothingToLose || s.busy || !s.mayReload) return null;
  if (s.hidden) return 'hidden';
  if (!s.idle) return null;
  return s.untouched ? 'load' : 'idle';
}

export interface StartUpdateEnv {
  serviceWorker?: Pick<ServiceWorkerContainer, 'getRegistration' | 'controller'> &
    Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  session?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload: () => void;
  now?: () => number;
  /** How long to wait for the registration and then for the new worker (ms). */
  timeoutMs?: number;
}

const browserEnv = (): StartUpdateEnv | null => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  let session: Storage | null = null;
  try {
    session = window.sessionStorage;
  } catch {
    /* blocked storage: no guard, so no reload either (see below) */
  }
  return {
    serviceWorker: navigator.serviceWorker,
    session,
    reload: () => window.location.reload(),
  };
};

const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);

/**
 * Activate a waiting service worker and reload onto it. Resolves `true` when the page is about to
 * reload (do not mount the planner), `false` to carry on as usual: no service worker, nothing
 * waiting, a first visit (no controller), a reload already tried this minute, storage blocked
 * (the guard cannot be kept), or a worker that did not take over in time.
 */
export async function activateWaitingWorker(
  env: StartUpdateEnv | null = browserEnv(),
): Promise<boolean> {
  const sw = env?.serviceWorker;
  if (!env || !sw || !sw.controller || !env.session) return false;
  const now = env.now ?? Date.now;
  const timeoutMs = env.timeoutMs ?? 1500;
  try {
    if (!mayReload(env.session, now())) return false;
    const registration = await within(sw.getRegistration(), timeoutMs);
    const waiting = registration?.waiting;
    if (!waiting || !markReload(env.session, now())) return false;

    return await new Promise<boolean>((resolve) => {
      const onChange = () => {
        clearTimeout(timer);
        resolve(true);
        env.reload();
      };
      const timer = setTimeout(() => {
        sw.removeEventListener('controllerchange', onChange);
        resolve(false);
      }, timeoutMs);
      sw.addEventListener('controllerchange', onChange, { once: true });
      waiting.postMessage({ type: 'SKIP_WAITING' });
    });
  } catch {
    return false;
  }
}
