import { useCallback, useEffect, useRef, useState } from 'react';
import { track, type AnalyticsProps } from '../lib/analytics';
import { errorProps, pastedSample } from '../lib/diagnostics';
import { requestPersistentStorageOnce } from '../lib/persist';
import { NewerPlanError } from '../lib/planVersion';
import { withDoc } from '../lib/plans';
import {
  createProject,
  defaultProjectName,
  deleteProjects,
  duplicateProject,
  findProject,
  parseProjectsImport,
  renameProject,
  updateProjectPlan,
} from '../lib/projects';
import type { PlanStore } from '../lib/storage';
import type { DesignMode, LockedProject, Plan, Project, SaveStatus, UnitSystem } from '../types';

export interface WorkingDoc {
  plan: Plan;
  designMode: DesignMode;
  unitSystem: UnitSystem;
  /** Whether the plan's units were chosen (stored with the plan, `Project['ui']`). */
  unitsChosen: boolean;
}

interface Options {
  store: PlanStore;
  initialProjects: Project[];
  /** Saved plans this build cannot open (listed only). */
  initialLocked: LockedProject[];
  initialProjectId: string | null;
  initialSaved: boolean;
  initialSavedAt: Date | null;
  /** The document currently being edited. */
  doc: WorkingDoc;
  /**
   * With no current plan: the name the working document is saved under when it is first autosaved
   * (instead of "Floor Plan - <date>"), and the analytics source then. A first visit: "My room".
   */
  initialNew?: NewProject;
}

/** How the next plan created by autosave is named, and where it came from (analytics). */
interface NewProject {
  name?: string;
  source: string;
}

const AUTOSAVE_DELAY_MS = 500;

/**
 * Saved floor plans + autosave of the working document into the current one.
 *
 * "Saved" is derived: the working document is saved when it is (by
 * reference) the snapshot last written. Any edit makes it unsaved and the
 * project is written 500ms after the last change; with no current project a
 * new one is created ("Floor Plan - <date>", as the original app did, unless it was given a name).
 *
 * Every write merges with what is stored (lib/storage.ts), so the list here also picks up plans
 * another tab saved meanwhile.
 */
export function useProjects({
  store,
  initialProjects,
  initialLocked,
  initialProjectId,
  initialSaved,
  initialSavedAt,
  doc,
  initialNew,
}: Options) {
  const [projects, setProjectsState] = useState(initialProjects);
  const [locked, setLocked] = useState(initialLocked);
  const projectsRef = useRef(initialProjects);
  const [currentProjectId, setCurrentProjectId] = useState(initialProjectId);
  const [saved, setSaved] = useState<WorkingDoc | null>(initialSaved ? doc : null);
  const [lastSavedAt, setLastSavedAt] = useState(initialSavedAt);
  const newProject = useRef<NewProject | null>(initialNew ?? null);
  /** The name the working document will be saved under (shown until it is). */
  const [pendingName, setPendingName] = useState(initialNew?.name ?? null);
  /** Plans deleted here this session: a merge must not bring them back from storage. */
  const deleted = useRef(new Set<string>());

  const docRef = useRef(doc);
  const currentIdRef = useRef(currentProjectId);
  useEffect(() => {
    docRef.current = doc;
    currentIdRef.current = currentProjectId;
  });

  const commitProjects = useCallback(
    (next: Project[]) => {
      const result = store.savePlans(next, deleted.current);
      const current = currentIdRef.current;
      const moved = current ? result.renamed.get(current) : undefined;
      if (moved) {
        currentIdRef.current = moved;
        setCurrentProjectId(moved);
      }
      projectsRef.current = result.projects;
      void requestPersistentStorageOnce();
      setProjectsState(result.projects);
      setLocked(result.locked);
    },
    [store],
  );

  const dirty =
    !saved ||
    saved.plan !== doc.plan ||
    saved.designMode !== doc.designMode ||
    saved.unitSystem !== doc.unitSystem ||
    saved.unitsChosen !== doc.unitsChosen;
  const saveStatus: SaveStatus = dirty ? 'unsaved' : 'saved';

  /** Write the working document into the current project (creating one if needed). */
  const saveNow = useCallback(() => {
    const current = docRef.current;
    const now = new Date();
    const id = currentIdRef.current;
    const existing = id ? findProject(projectsRef.current, id) : undefined;
    if (existing) {
      const plan = withDoc(current.plan, existing.plan.name, current.unitSystem);
      commitProjects(
        updateProjectPlan(
          projectsRef.current,
          existing.id,
          plan,
          current.designMode,
          now,
          current.unitsChosen,
        ),
      );
    } else {
      const name = newProject.current?.name ?? defaultProjectName(now);
      const project = createProject(
        name,
        withDoc(current.plan, name, current.unitSystem),
        now,
        current.designMode,
        current.unitsChosen,
      );
      currentIdRef.current = project.id;
      setCurrentProjectId(project.id);
      commitProjects([...projectsRef.current, project]);
      track('project_created', { source: newProject.current?.source ?? 'autosave' });
      newProject.current = null;
      setPendingName(null);
    }
    setSaved(current);
    setLastSavedAt(now);
  }, [commitProjects]);

  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(saveNow, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, doc.plan, doc.designMode, doc.unitSystem, doc.unitsChosen, saveNow]);

  /** Make `project` current; `snapshot` is the document the editor now shows for it. */
  const select = useCallback((project: Project, snapshot: WorkingDoc) => {
    newProject.current = null;
    setPendingName(null);
    currentIdRef.current = project.id;
    setCurrentProjectId(project.id);
    setSaved(snapshot);
    setLastSavedAt(project.updatedAt ? new Date(project.updatedAt) : new Date());
  }, []);

  /** Detach from the current project; the next autosave creates a new one. */
  const startNew = useCallback((source = 'new') => {
    newProject.current = { source };
    setPendingName(null);
    currentIdRef.current = null;
    setCurrentProjectId(null);
    setSaved(null);
  }, []);

  /** Save the working document as a new named project and make it current. */
  const createNamed = useCallback(
    (name: string, source: string, snapshot: WorkingDoc = docRef.current): Project => {
      const project = createProject(
        name,
        withDoc(snapshot.plan, name, snapshot.unitSystem),
        new Date(),
        snapshot.designMode,
        snapshot.unitsChosen,
      );
      select(project, snapshot);
      commitProjects([...projectsRef.current, project]);
      track('project_created', { source });
      return project;
    },
    [commitProjects, select],
  );

  const rename = useCallback(
    (id: string, name: string) => {
      commitProjects(renameProject(projectsRef.current, id, name));
      track('project_renamed');
    },
    [commitProjects],
  );

  const duplicate = useCallback(
    (ids: string[]) => {
      const copies = ids
        .map((id) => findProject(projectsRef.current, id))
        .filter((p): p is Project => !!p)
        .map((p) => duplicateProject(p));
      if (!copies.length) return;
      commitProjects([...projectsRef.current, ...copies]);
      for (let i = 0; i < copies.length; i++) track('project_created', { source: 'duplicate' });
    },
    [commitProjects],
  );

  const remove = useCallback(
    (ids: string[]) => {
      for (const id of ids) deleted.current.add(id);
      commitProjects(deleteProjects(projectsRef.current, ids));
      if (currentIdRef.current && ids.includes(currentIdRef.current)) {
        // Like the original: the working layout stays; the next edit autosaves it as a new plan.
        currentIdRef.current = null;
        setCurrentProjectId(null);
      }
      track('project_deleted', { count: ids.length });
    },
    [commitProjects],
  );

  /** Import an exported projects file; returns how many plans were added. Throws on bad input. */
  const importFile = useCallback(
    (text: string): number => {
      // A file that is not imported: why, with a capped sample of it, so it can be reproduced.
      const failed = (why: AnalyticsProps) =>
        track('import_failed', { kind: 'projects', ...why, ...pastedSample(text) });
      let imported: Project[];
      try {
        imported = parseProjectsImport(text, projectsRef.current.length);
      } catch (err) {
        failed({
          problem:
            err instanceof NewerPlanError
              ? 'newer'
              : err instanceof SyntaxError
                ? 'not_json'
                : 'invalid',
          ...errorProps(err),
        });
        throw err;
      }
      if (imported.length === 0) failed({ problem: 'no_plans' });
      commitProjects([...projectsRef.current, ...imported]);
      track('import_json', { kind: 'projects', count: imported.length });
      return imported.length;
    },
    [commitProjects],
  );

  return {
    projects,
    locked,
    currentProjectId,
    currentProject: findProject(projects, currentProjectId),
    pendingName,
    saveStatus,
    lastSavedAt,
    saveNow,
    select,
    startNew,
    createNamed,
    rename,
    duplicate,
    remove,
    importFile,
  };
}

export type ProjectsApi = ReturnType<typeof useProjects>;
