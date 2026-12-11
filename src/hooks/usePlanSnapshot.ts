import { useEffect, useRef } from 'react';
import { analyticsAllowed, analyticsSessionId, editCount, trackOnHide } from '../lib/analytics';
import { claimSnapshot, contentHash, planProps } from '../lib/insights';
import { planContent } from '../lib/plans';
import { createMemoryStorage, type StorageLike } from '../lib/storage';
import type { DesignMode, Plan, UnitSystem } from '../types';

export interface SnapshotState {
  /** The plan being edited, with its current name (Planner's `doc`). */
  plan: Plan;
  /** The saved plan it is (null: not saved yet). */
  projectId: string | null;
  /** Changes when another plan is opened or started (`History.resets`). */
  generation: number;
  /** Plans saved on this device. */
  projects: number;
  unitSystem: UnitSystem;
  mode: DesignMode;
  /** The step's view: the room, the pieces on the plan, or the ones set aside. */
  activeStep: 'room' | 'furniture' | 'set_aside';
  /** Phones: how far the editor sheet is open. */
  sheetDetent?: string;
}

/** This page's stand-in for PostHog's session id before the SDK has loaded. */
const PAGE_SESSION = `page-${Date.now().toString(36)}`;

/** Session storage, or this page's memory when it cannot be written. */
const sessionStore = (): StorageLike => {
  try {
    window.sessionStorage.setItem('rp:probe', '1');
    window.sessionStorage.removeItem('rp:probe');
    return window.sessionStorage;
  } catch {
    return createMemoryStorage();
  }
};

/** The hash of a plan's content: its rooms and pieces, not its name or units. */
const hashOf = (plan: Plan): string => contentHash(planContent(plan));

/**
 * `plan_snapshot`: when the page is hidden or closed and the plan changed since the last snapshot
 * of it in this analytics session (or since it was opened, before any), the plan in counts and
 * sizes (lib/insights.ts) with the number of tracked edit actions since it was opened here, the
 * step and the sheet's height. So the last one for a plan is the state it was left in. At most 5
 * per session (`claimSnapshot`), sent as a beacon. Nothing is sent or stored when analytics is off.
 */
export function usePlanSnapshot(state: SnapshotState): void {
  const latest = useRef(state);
  /** The plan as it was opened here (or last switched to), its hash and the edit count then. */
  const base = useRef<{ generation: number; plan: Plan; hash?: string; edits: number }>({
    generation: state.generation,
    plan: state.plan,
    edits: editCount(),
  });

  useEffect(() => {
    latest.current = state;
    if (state.generation !== base.current.generation) {
      base.current = { generation: state.generation, plan: state.plan, edits: editCount() };
    }
  });

  useEffect(() => {
    let store: StorageLike | null = null;
    const onHide = (e: Event) => {
      if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return;
      const s = latest.current;
      const b = base.current;
      if (s.plan === b.plan || !analyticsAllowed()) return;
      b.hash ??= hashOf(b.plan);
      const session = analyticsSessionId() ?? PAGE_SESSION;
      const project = s.projectId ?? 'unsaved';
      store ??= sessionStore();
      if (!claimSnapshot(session, project, hashOf(s.plan), store, { base: b.hash })) return;
      trackOnHide('plan_snapshot', {
        ...planProps(s.plan, { projects: s.projects, unitSystem: s.unitSystem }),
        edits: editCount() - b.edits,
        mode: s.mode,
        active_step: s.activeStep,
        ...(s.sheetDetent ? { sheet_detent: s.sheetDetent } : {}),
      });
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);
}
