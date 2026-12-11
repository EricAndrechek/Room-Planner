/**
 * PWA runtime: service-worker registration, update/offline notices, the install
 * prompt and storage persistence. A tiny external store (no React) so the
 * registration happens once per page and any component can subscribe.
 *
 * Updates. A new build installs in the background and waits. Activating it always reloads the
 * page: after a deploy the server only has the new build's files, so a page still running the old
 * code under the new worker would fail to load its lazy parts (export, dialogs). It is applied as
 * soon as that loses nothing:
 * - at start, before the planner mounts, if it was already waiting (lib/swStart.ts, `at: 'start'`);
 * - without asking (`quietUpdate` in lib/swStart.ts) when the tab goes to the background
 *   (`at: 'hidden'`), or in a visible tab once nobody has pressed, typed, scrolled or moved the
 *   pointer for 5 s (`at: 'load'` if nothing at all since the page loaded, else `at: 'idle'`).
 *   "Loses nothing": the planner's signal (`setNothingToLose`: no undo or redo step, the plan
 *   saved, storage working), and no dialog open, no text field focused, no press or drag under way
 *   (`pageBusy`);
 * - when there is something to lose, the "Update available" toast offers it (`at: 'toast'`).
 * Only the planner registers the worker; the other pages have no update code of their own.
 */
import { registerSW } from 'virtual:pwa-register';
import { track } from './analytics';
import { markReload, mayReload, quietUpdate } from './swStart';

/** Chromium's install-prompt event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /**
   * A new build is waiting and reloading now would lose something (undo history): the toast
   * offers it. With nothing to lose it applies by itself and this stays false.
   */
  needRefresh: boolean;
  /** The app was just cached for offline use for the first time. */
  offlineReady: boolean;
  /** The browser offered installation (Chromium only). */
  canInstall: boolean;
  /** Running as an installed app already. */
  standalone: boolean;
}

const OFFLINE_NOTICE_KEY = 'room-planner-offline-notice';
/**
 * How often a long-lived tab or installed app asks for a new `sw.js`, besides each return to the
 * tab. `sw.js` is a static asset (not in wrangler.jsonc `run_worker_first`): a check never runs the
 * Worker, and an unchanged one is a 304.
 */
const UPDATE_CHECK_MS = 15 * 60 * 1000;
/** A visible tab is reloaded for an update only after this long without input. */
const IDLE_MS = 5000;
/** What counts as input: any press, key, wheel or pointer move. */
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

let state: PwaState = {
  needRefresh: false,
  offlineReady: false,
  canInstall: false,
  standalone: isStandalone(),
};
const listeners = new Set<() => void>();
const setState = (patch: Partial<PwaState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const subscribePwa = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getPwaState = () => state;

const flag = {
  get(key: string): boolean {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  },
  set(key: string) {
    try {
      localStorage.setItem(key, '1');
    } catch {
      /* private mode: the notice may repeat, nothing else */
    }
  },
};

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let started = false;

/** How an update was applied (`app_update_applied`'s `at`; `start` is lib/swStart.ts's). */
export type UpdateHow = 'toast' | 'load' | 'idle' | 'hidden';

/** The planner's word that a reload would lose nothing (Planner.tsx); false until it says so. */
let nothingToLose = false;
/** When the last input came (`Date.now()`), or null: none since the page loaded. */
let lastInput: number | null = null;
/** Pointers pressed now (a press, a drag). */
const pressed = new Set<number>();
/** A new build is installed and waiting (the toast may have been dismissed; it still waits). */
let waiting = false;
let applying = false;
/** The user dismissed "Update available": not shown again for this build. */
let dismissed = false;
/** The next look at a waiting update, while there is nothing to lose but the user is busy. */
let retry: ReturnType<typeof setTimeout> | undefined;
/**
 * The page is being left (a reload, a link, closing the tab), which also hides it. Not a moment to
 * apply: the next page has already been fetched through the old worker, and would run its old code
 * under the new one. The next start applies it instead (lib/swStart.ts).
 */
let leaving = false;

const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** A dialog is open, a text field has focus or a pointer is pressed: a reload would cut it short. */
function pageBusy(): boolean {
  if (pressed.size > 0) return true;
  if (document.querySelector('[role="dialog"], dialog[open]')) return true;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true;
  return (
    el instanceof HTMLInputElement && /^(text|search|number|email|url|tel|password)$/.test(el.type)
  );
}

/**
 * A waiting update: apply it now if that loses nothing (see the top of this file); else, with
 * nothing to lose, look again in a moment; else (something to lose) show "Update available".
 */
function considerUpdate(): void {
  clearTimeout(retry);
  if (!waiting || applying || leaving) return;
  const quietFor = lastInput === null ? Infinity : Date.now() - lastInput;
  const how = quietUpdate({
    hidden: document.visibilityState === 'hidden',
    untouched: lastInput === null,
    idle: quietFor >= IDLE_MS,
    nothingToLose,
    busy: pageBusy(),
    mayReload: mayReload(session()),
  });
  if (how) return applyUpdate(how);
  if (nothingToLose)
    retry = setTimeout(considerUpdate, quietFor < IDLE_MS ? IDLE_MS - quietFor : IDLE_MS);
  // The toast only when there is something to lose: otherwise the update applies by itself.
  const needRefresh = !nothingToLose && !dismissed;
  if (state.needRefresh !== needRefresh) setState({ needRefresh });
}

/**
 * The planner says whether reloading now would lose nothing: no undo or redo step, the plan saved
 * and storage working (Planner.tsx). A waiting update may apply as soon as it does.
 */
export function setNothingToLose(value: boolean): void {
  nothingToLose = value;
  considerUpdate();
}

/** Register the service worker and start listening for install events. Idempotent, browser only. */
export function initPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    if (!isStandalone()) setState({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    setState({ canInstall: false, standalone: true });
    track('pwa_installed');
  });
  window.matchMedia('(display-mode: standalone)').addEventListener('change', () => {
    setState({ standalone: isStandalone() });
  });

  if (!('serviceWorker' in navigator)) return;

  const onInput = (e: Event) => {
    lastInput = Date.now();
    if (e.type === 'pointerdown') pressed.add((e as PointerEvent).pointerId);
  };
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, onInput, { capture: true, passive: true });
  }
  const released = (e: Event) => pressed.delete((e as PointerEvent).pointerId);
  window.addEventListener('pointerup', released, { capture: true, passive: true });
  window.addEventListener('pointercancel', released, { capture: true, passive: true });
  // A release outside the window may never arrive; leaving the window ends any press.
  window.addEventListener('blur', () => pressed.clear());

  // `pagehide` comes before the `visibilitychange` of a page being left; `pageshow` when it is
  // shown again from the back/forward cache.
  window.addEventListener('pagehide', () => (leaving = true));
  window.addEventListener('pageshow', () => (leaving = false));

  let registration: ServiceWorkerRegistration | undefined;
  // Long-lived tabs and installed apps should notice new builds without a manual reload.
  const check = () => {
    if (registration && navigator.onLine) registration.update().catch(() => {});
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') return check();
    pressed.clear(); // a release while hidden may never arrive
    considerUpdate();
  });

  updateSW = registerSW({
    immediate: true,
    onNeedRefresh: () => {
      waiting = true;
      considerUpdate();
    },
    onOfflineReady: () => {
      if (flag.get(OFFLINE_NOTICE_KEY)) return;
      flag.set(OFFLINE_NOTICE_KEY);
      setState({ offlineReady: true });
    },
    onRegisteredSW: (_url, reg) => {
      if (!reg) return;
      registration = reg;
      setInterval(check, UPDATE_CHECK_MS);
    },
  });
}

/** Activate the waiting service worker and reload. Data autosaves, so this is safe. */
export function applyUpdate(how: UpdateHow = 'toast'): void {
  if (applying) return;
  applying = true;
  clearTimeout(retry);
  setState({ needRefresh: false });
  // The loop guard (lib/swStart.ts): after an update reload, no other is started without asking
  // for a minute.
  markReload(session());
  track('app_update_applied', { at: how });
  // Reload on controllerchange ourselves: workbox-window only reloads when the page already had
  // a controller at registration, which is not true for a tab that has been open since the first visit.
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  });
  void updateSW?.(false);
}

export function dismissOfflineReady(): void {
  setState({ offlineReady: false });
}

export function dismissUpdate(): void {
  dismissed = true;
  setState({ needRefresh: false });
}

/** Show the browser's install dialog (only possible after `beforeinstallprompt`). */
export async function promptInstall(): Promise<void> {
  const event = deferredPrompt;
  if (!event) return;
  track('pwa_install_prompted');
  deferredPrompt = null;
  setState({ canInstall: false });
  try {
    await event.prompt();
    await event.userChoice;
  } catch {
    /* the browser refused to show it; nothing to recover */
  }
}
