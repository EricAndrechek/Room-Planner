import { lazy, Suspense, useEffect, useState } from 'react';
import { captureError, track } from '../lib/analytics';
import {
  boot,
  bootFromStorage,
  storageProblem,
  type BootResult,
  type LinkProblem,
} from '../lib/boot';
import { hasShareLink } from '../core/share/link';
import { errorProps, linkSample } from '../lib/diagnostics';
import { isOwnLink, linkProps } from '../lib/insights';
import { reportLoadProblems, reportWriteFailures } from '../lib/persist';
import { createPlanStore, getBrowserStorage } from '../lib/storage';
import { activateWaitingWorker } from '../lib/swStart';
import { startTranslationSupport } from '../lib/translation';
import { ErrorBoundary } from './ErrorBoundary';
import { Planner } from './planner/Planner';

// Before the planner mounts: browser page translation must not break React's DOM updates.
if (typeof window !== 'undefined') startTranslationSupport();

const store = typeof window === 'undefined' ? null : createPlanStore(getBrowserStorage());
if (store) reportWriteFailures(store);

/**
 * Started as the module loads: a build that installed last time takes over before the planner
 * mounts, with one reload (lib/swStart.ts). Resolves true when that reload is under way.
 */
const startUpdate: Promise<boolean> =
  typeof window === 'undefined'
    ? Promise.resolve(false)
    : activateWaitingWorker().then((reloading) => {
        if (reloading) track('app_update_applied', { at: 'start' });
        return reloading;
      });

// Only fetched when a link could not be opened.
const LinkProblemDialog = lazy(() => import('./LinkProblemDialog'));

/**
 * Island root (rendered with `client:only="react"`). Resolves the start-up
 * state - synchronously from storage, or asynchronously when the URL carries
 * a share link (decompression is async) - then mounts the planner. A link that cannot be opened
 * (too new for this build, or damaged) leaves the URL as it is and shows why.
 */
function PlannerBoot() {
  const [result, setResult] = useState<BootResult | null>(() => {
    if (!store || hasShareLink(window.location.href)) return null;
    const state = bootFromStorage(store);
    return { state, shared: null, linkProblem: storageProblem(state) };
  });

  const [linkProblem, setLinkProblem] = useState<LinkProblem | null>(
    () => result?.linkProblem ?? null,
  );

  useEffect(() => {
    if (result || !store) return;
    let cancelled = false;
    boot(window.location.href, store)
      .then((r) => {
        if (cancelled) return;
        if (r.linkProblem) setLinkProblem(r.linkProblem);
        // A link that was not opened: why, with a capped sample of it, so it can be reproduced.
        if (r.linkFailure) track('share_link_failed', r.linkFailure);
        if (r.shared) {
          window.history.replaceState(window.history.state, '', r.shared.cleanUrl);
          // Its id and form, and whether this device made it (the Share dialog keeps the ids).
          const own = r.link?.link_id
            ? { is_own_link: isOwnLink(r.link.link_id, getBrowserStorage()) }
            : {};
          track('share_link_opened', {
            legacy: r.shared.legacy,
            source: r.shared.source,
            ...r.link,
            ...own,
          });
          if (r.shared.createdProject) track('project_created', { source: 'share_link' });
        }
        setResult(r);
      })
      .catch((err: unknown) => {
        captureError(err, { source: 'boot' });
        const href = window.location.href;
        void linkProps(href).then((link) =>
          track('share_link_failed', {
            stage: 'boot',
            problem: 'error',
            ...link,
            ...errorProps(err),
            ...linkSample(href),
          }),
        );
        if (!cancelled) setResult({ state: bootFromStorage(store), shared: null });
      });
    return () => {
      cancelled = true;
    };
  }, [result]);

  useEffect(() => {
    if (!result) return;
    document.documentElement.dataset.plannerReady = 'true';
    // Stored plans that could not be read at start-up, each reported once.
    if (store) reportLoadProblems(store);
  }, [result]);

  if (!result || !store) return null;
  return (
    <>
      <Planner store={store} initial={result.state} />
      {linkProblem && (
        <Suspense fallback={null}>
          <LinkProblemDialog problem={linkProblem} onClose={() => setLinkProblem(null)} />
        </Suspense>
      )}
    </>
  );
}

export default function PlannerApp() {
  // Nothing reads the link or touches storage until the newest build is known to be running.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void startUpdate.then((reloading) => {
      if (!cancelled && !reloading) setStarted(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!started) return null;
  return (
    <ErrorBoundary>
      <PlannerBoot />
    </ErrorBoundary>
  );
}
