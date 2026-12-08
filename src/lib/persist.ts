import { track } from './analytics';
import type { PlanStore } from './storage';

const PERSIST_ASKED_KEY = 'room-planner-persist-asked';
/** Fingerprints of stored texts already reported as unreadable (a JSON list, newest last). */
export const REPORTED_KEY = 'room-planner-reported';
const MAX_REPORTED = 50;

/**
 * Report what storage could not read at start-up (`storage_load_failed`: why, with a capped
 * sample of the stored text). Once per stored text on this device: a plan that stays unreadable
 * is not reported again on every visit.
 */
export function reportLoadProblems(store: PlanStore, send: typeof track = track): void {
  const problems = store.loadProblems();
  if (!problems.length) return;
  let reported: string[] = [];
  try {
    const stored: unknown = JSON.parse(store.storage.getItem(REPORTED_KEY) ?? '[]');
    if (Array.isArray(stored)) reported = stored.filter((v) => typeof v === 'string');
  } catch {
    /* unreadable: report again */
  }
  const fresh = problems.filter((p) => !reported.includes(String(p.fingerprint)));
  if (!fresh.length) return;
  for (const p of fresh) send('storage_load_failed', p);
  try {
    const next = [...reported, ...fresh.map((p) => String(p.fingerprint))].slice(-MAX_REPORTED);
    store.storage.setItem(REPORTED_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: reported again next time */
  }
}

/**
 * Report the first write that fails this session (`storage_write_failed`: which key, how big,
 * and the browser's error). Later failures are the same one again: every autosave fails.
 */
export function reportWriteFailures(store: PlanStore, send: typeof track = track): void {
  let sent = false;
  store.onFailure((_what, detail) => {
    if (sent) return;
    sent = true;
    send('storage_write_failed', detail);
  });
}

/**
 * Ask the browser not to evict our storage. Called once, after the first
 * successful project save (a moment when there is something worth keeping).
 */
export async function requestPersistentStorageOnce(): Promise<void> {
  try {
    if (localStorage.getItem(PERSIST_ASKED_KEY) === '1') return;
  } catch {
    return;
  }
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage || typeof storage.persist !== 'function') return;
  try {
    localStorage.setItem(PERSIST_ASKED_KEY, '1');
  } catch {
    /* ignore */
  }
  try {
    const granted = (await storage.persisted?.()) || (await storage.persist());
    track('storage_persist_result', { granted });
  } catch {
    track('storage_persist_result', { granted: false });
  }
}
