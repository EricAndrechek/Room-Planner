/**
 * Start-up state resolution: storage (migrated on the first boot) -> persisted state -> shared
 * link (if the URL carries one). Kept free of React so it can be unit tested.
 */
import { loadPlan, type LoadIssue } from '../core/load';
import { readSharePayload, stripShareLink, type LinkSource } from '../core/share/link';
import { detectVersion } from '../core/version';
import type { Plan, Project, SaveStatus } from '../types';
import type { AnalyticsProps } from './analytics';
import { DESIGN_MODES, isUnitSystem } from './constants';
import { linkSample, readFailureProps } from './diagnostics';
import { linkProps, safeLinkFacts, type LinkProps } from './insights';
import { newerPlanVersion } from './planVersion';
import { editablePlan, withDoc } from './plans';
import { SHARED_PROJECT_NAME, createProject, findDuplicateProject, findProject } from './projects';
import { inSync, type PersistedState, type PlanStore } from './storage';

export interface BootState extends PersistedState {
  saveStatus: SaveStatus;
  lastSavedAt: Date | null;
}

export interface SharedBootInfo {
  legacy: boolean;
  /** What kind of link it was: a share link, `?config=`, or a hand-written `#plan=`. */
  source: LinkSource;
  /** A new project was created for the link (false: an identical one already existed). */
  createdProject: boolean;
  /** The current URL with the share payload removed. */
  cleanUrl: string;
}

/**
 * A plan that was not opened: a share link made by a newer Room Planner (the URL is left as it
 * is, so it opens after an update) or holding what this build's editor cannot show yet, a damaged
 * link (cut off or mangled when it was copied), or the working plan in storage, saved by a newer
 * Room Planner. Either way nothing was written over.
 */
export type LinkProblem =
  | { kind: 'newer'; version: number; where?: 'link' | 'storage' }
  | { kind: 'unsupported'; where?: 'link' | 'storage' }
  | { kind: 'damaged' };

export interface BootResult {
  state: BootState;
  shared: SharedBootInfo | null;
  linkProblem?: LinkProblem;
  /**
   * The URL carried a link that was not opened: why, its id and form, and a capped sample of the
   * link, for analytics (`share_link_failed`, lib/diagnostics.ts). Only set when a link failed.
   */
  linkFailure?: AnalyticsProps;
  /**
   * The URL's link, as analytics names it (lib/insights.ts): its id, form and lengths, and once
   * its plan is read, the plan's compact JSON length, format version and name length. Never the
   * link or the name.
   */
  link?: Partial<LinkProps>;
}

/** Load (and on the first boot, migrate) everything from storage. */
export const bootFromStorage = (store: PlanStore, now: Date = new Date()): BootState => {
  const persisted = store.load(now);
  const current = findProject(persisted.projects, persisted.currentProjectId);
  if (!current) {
    // Unknown id (e.g. the project was deleted in another tab): start a new plan
    // instead of silently autosaving into nothing.
    return { ...persisted, currentProjectId: null, saveStatus: 'unsaved', lastSavedAt: null };
  }
  return {
    ...persisted,
    saveStatus: inSync(persisted) ? 'saved' : 'unsaved',
    lastSavedAt: current.updatedAt ? new Date(current.updatedAt) : null,
  };
};

/** The working-plan problem the planner starts with, if any. */
export const storageProblem = (state: BootState): LinkProblem | undefined =>
  state.workingLocked
    ? state.workingLocked.reason === 'newer'
      ? { kind: 'newer', version: state.workingLocked.version, where: 'storage' }
      : { kind: 'unsupported', where: 'storage' }
    : undefined;

/** Whether a shared document carries a name of its own (the sharer's plan name). */
const hasName = (data: unknown): boolean => {
  const raw = Array.isArray(data)
    ? (data as unknown[])[1]
    : (data as Record<string, unknown> | null)?.name;
  return typeof raw === 'string' && raw !== '';
};

/**
 * Open a shared plan: it becomes the working plan, saved as its own project (named after the
 * sharer's plan) unless an identical project already exists, in which case that one is reopened.
 * Writes through to storage. It shows in the units the link carries (a metric plan stays metric),
 * which count as chosen (a size typed in another unit does not switch the plan); a link without
 * units shows in this device's.
 */
export const applySharedLink = (
  state: BootState,
  link: { plan: Plan; name: string },
  store: PlanStore,
  now: Date = new Date(),
): { state: BootState; createdProject: boolean } => {
  const duplicate = findDuplicateProject(state.projects, link.plan);
  // What the link itself carries, before it is shown in any units.
  const linkUnits = link.plan.settings?.unitSystem;
  const unitSystem = isUnitSystem(linkUnits) ? linkUnits : state.unitSystem;
  const unitsChosen = state.unitsChosen || isUnitSystem(linkUnits);

  let projects: Project[] = state.projects;
  let locked = state.locked;
  let project: Project;
  if (duplicate) {
    project = duplicate;
  } else {
    const doc = withDoc(link.plan, link.name, unitSystem);
    project = createProject(link.name, doc, now, undefined, unitsChosen);
    ({ projects, locked } = store.savePlans([...projects, project]));
  }
  const plan = withDoc(project.plan, project.plan.name, unitSystem);
  store.saveUi({ currentPlanId: project.id, designMode: state.designMode, unitsChosen });
  store.saveWorking(plan);

  return {
    state: {
      ...state,
      plan,
      unitSystem,
      unitsChosen,
      projects,
      locked,
      currentProjectId: project.id,
      saveStatus: 'saved',
      lastSavedAt: duplicate ? new Date(duplicate.updatedAt) : now,
    },
    createdProject: !duplicate,
  };
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A document from a link or the JSON box, read for the editor: `ok` with the plan, or why not.
 * Before the plan format a document was only accepted with a room size and a list of pieces.
 */
export function readSharedPlan(data: unknown):
  | { ok: true; plan: Plan; name: string; named: boolean }
  | { ok: false; problem: 'newer'; version: number }
  /** `why`: what this build's editor cannot show. */
  | { ok: false; problem: 'unsupported'; why: string[] }
  /** `issues`: the fields that failed, when the document got as far as being read. */
  | { ok: false; problem: 'invalid'; issues?: LoadIssue[] } {
  const newer = newerPlanVersion(data);
  if (newer !== null) return { ok: false, problem: 'newer', version: newer };
  const v = detectVersion(data);
  if (v !== null && v < 4 && !(isObject(data) && Array.isArray(data.items))) {
    return { ok: false, problem: 'invalid' };
  }
  const r = loadPlan(data, 'lenient');
  if (!r.ok) {
    return r.reason === 'newer'
      ? { ok: false, problem: 'newer', version: r.version }
      : { ok: false, problem: 'invalid', issues: r.issues };
  }
  const e = editablePlan(r.plan);
  if (!e.ok) return { ok: false, problem: 'unsupported', why: e.why };
  const named = hasName(data);
  return { ok: true, plan: e.plan, name: named ? e.plan.name : SHARED_PROJECT_NAME, named };
}

/**
 * Full start-up: storage, then any share link in `href`. A link too new for this build (or holding
 * what it cannot show), or one that cannot be decoded, is reported in `linkProblem` and changes
 * nothing.
 */
export const boot = async (
  href: string,
  store: PlanStore,
  now: Date = new Date(),
): Promise<BootResult> => {
  const state = bootFromStorage(store, now);
  const fromStorage = storageProblem(state);
  const payload = await readSharePayload(href);
  if (payload.status === 'none') return { state, shared: null, linkProblem: fromStorage };
  const link = await linkProps(href);
  // What a failed link reports: the stage it failed at, why, and the link itself (capped).
  const source =
    'source' in payload && payload.source
      ? payload.source
      : 'legacy' in payload && payload.legacy
        ? 'legacy'
        : 'share';
  const failure = (stage: 'decode' | 'read', why: AnalyticsProps): AnalyticsProps => ({
    stage,
    source,
    ...link,
    ...why,
    ...linkSample(href),
  });
  if (payload.status === 'unsupported') {
    // `#s=` in a browser without DecompressionStream: the link is not opened.
    return {
      state,
      shared: null,
      linkProblem: fromStorage,
      linkFailure: failure('decode', { problem: 'no_decompression' }),
      link,
    };
  }
  if (payload.status === 'damaged') {
    return {
      state,
      shared: null,
      linkProblem: { kind: 'damaged' },
      linkFailure: failure('decode', { problem: 'damaged' }),
      link,
    };
  }
  const read = readSharedPlan(payload.data);
  if (!read.ok) {
    const version = detectVersion(payload.data);
    const linkRead = version === null ? link : { ...link, plan_version: version };
    const linkProblem: LinkProblem =
      read.problem === 'newer'
        ? { kind: 'newer', version: read.version, where: 'link' }
        : read.problem === 'unsupported'
          ? { kind: 'unsupported', where: 'link' }
          : { kind: 'damaged' };
    return {
      state,
      shared: null,
      linkProblem,
      linkFailure: { ...failure('read', readFailureProps(read, payload.data)), ...linkRead },
      link: linkRead,
    };
  }
  // A first visit through a link opens it in Furniture (a first visit without one starts on an
  // empty room in Room Setup): the link's plan is what they came to arrange.
  const base = state.firstVisit ? { ...state, designMode: DESIGN_MODES.FURNITURE } : state;
  const applied = applySharedLink(base, read, store, now);
  return {
    state: applied.state,
    shared: {
      legacy: payload.legacy,
      source: payload.source ?? (payload.legacy ? 'legacy' : 'share'),
      createdProject: applied.createdProject,
      cleanUrl: stripShareLink(href),
    },
    linkProblem: fromStorage,
    link: link.link_id ? { ...link, ...safeLinkFacts(read.plan, payload.data) } : link,
  };
};
