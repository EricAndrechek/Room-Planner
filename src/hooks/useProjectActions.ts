import { track } from '../lib/analytics';
import { downloadFile } from '../lib/browser';
import { DESIGN_MODES, isUnitSystem } from '../lib/constants';
import { blankPlan, samePlan, starterPlan } from '../lib/plans';
import { EXAMPLE_PROJECT_NAME, buildExportFile, exportFileName } from '../lib/projects';
import type { DesignMode, Plan, Project, Selection, UnitSystem } from '../types';
import type { History } from './useHistory';
import type { useProjects } from './useProjects';

/** What a new plan starts from: an empty room, or the sample bedroom ("Try the example"). */
export type NewPlanStart = 'blank' | 'sample';

/** A plan read from the JSON box: `named` when the document carried a name of its own. */
export interface ImportedPlan {
  plan: Plan;
  name: string;
  named: boolean;
}

interface Options {
  history: History<Plan>;
  projects: ReturnType<typeof useProjects>;
  designMode: DesignMode;
  unitSystem: UnitSystem;
  unitsChosen: boolean;
  setDesignMode: (mode: DesignMode) => void;
  setUnitSystem: (units: UnitSystem) => void;
  /** Whether the plan's units were chosen (see `WorkingDoc`). */
  setUnitsChosen: (chosen: boolean) => void;
  setSelection: (selection: Selection | null) => void;
  /** Close the file browser (after opening or starting a project). */
  closeFiles: () => void;
}

/**
 * Project-level actions that touch both the saved projects and the working
 * document: new, open, rename, import a shared layout, export projects as JSON.
 */
export function useProjectActions({
  history,
  projects,
  designMode,
  unitSystem,
  unitsChosen,
  setDesignMode,
  setUnitSystem,
  setUnitsChosen,
  setSelection,
  closeFiles,
}: Options) {
  /** Open a saved plan, in the step it was left in (or `mode`). */
  const openProject = (project: Project, mode = project.ui?.designMode ?? designMode) => {
    const next = project.plan;
    const stored = next.settings?.unitSystem;
    const units = isUnitSystem(stored) ? stored : unitSystem;
    const chosen = project.ui?.unitsChosen !== false;
    history.reset(next);
    setDesignMode(mode);
    setUnitSystem(units);
    setUnitsChosen(chosen);
    projects.select(project, {
      plan: next,
      designMode: mode,
      unitSystem: units,
      unitsChosen: chosen,
    });
    setSelection(null);
    closeFiles();
    track('project_opened');
  };

  /**
   * "Try the example": the sample bedroom as a plan of its own, "Example bedroom", in the Items
   * step (its pieces are what it is for). An untouched one already saved is opened instead of
   * adding another. The current plan is kept: its last edits are saved first (autosave may not
   * have run yet), and it stays in My Floor Plans. Returns false when the example was already the
   * plan being edited.
   */
  const openExample = (source: 'example' | 'new_example'): boolean => {
    if (projects.saveStatus !== 'saved') projects.saveNow();
    const sample = starterPlan();
    const kept = projects.projects.find(
      (p) => p.plan.name === EXAMPLE_PROJECT_NAME && samePlan(p.plan, sample),
    );
    const mode = DESIGN_MODES.FURNITURE;
    if (kept) {
      const already = kept.id === projects.currentProjectId;
      openProject(kept, mode);
      return !already;
    }
    history.reset(sample);
    setDesignMode(mode);
    // The example's sizes were written in its units: a size typed in another one stays one size,
    // it does not switch the plan (unitsChosen).
    setUnitsChosen(true);
    projects.createNamed(EXAMPLE_PROJECT_NAME, source, {
      plan: sample,
      designMode: mode,
      unitSystem,
      unitsChosen: true,
    });
    setSelection(null);
    closeFiles();
    return true;
  };

  /**
   * Start a new plan: an empty room, or the example (`openExample`). The current plan is kept: its
   * last edits are saved first (autosave may not have run yet), and it stays in My Floor Plans.
   */
  const newProject = (start: NewPlanStart = 'blank') => {
    if (start === 'sample') {
      openExample('new_example');
      return;
    }
    if (projects.saveStatus !== 'saved') projects.saveNow();
    history.reset(blankPlan());
    setDesignMode(DESIGN_MODES.ROOM_SETUP);
    projects.startNew('new_blank');
    setSelection(null);
    closeFiles();
  };

  const renameCurrent = (name: string) => {
    if (projects.currentProjectId) projects.rename(projects.currentProjectId, name);
    else projects.createNamed(name, 'rename');
  };

  /**
   * A plan pasted in the Share dialog replaces the working one (one undo step). One that carries
   * units counts as having chosen them.
   */
  const importConfig = ({ plan, name, named }: ImportedPlan) => {
    const chosen = unitsChosen || !!plan.settings?.unitSystem;
    history.apply(() => plan);
    setSelection(null);
    setUnitsChosen(chosen);
    if (named) {
      projects.createNamed(name, 'import', { plan, designMode, unitSystem, unitsChosen: chosen });
    }
    track('import_json', { kind: 'layout' });
  };

  const exportProjects = (ids: string[]) => {
    const list = projects.projects.filter((p) => ids.includes(p.id));
    if (!list.length) return;
    downloadFile(exportFileName(list), JSON.stringify(buildExportFile(list), null, 2));
    track('export_json', { kind: 'projects', count: list.length });
  };

  return { openProject, openExample, newProject, renameCurrent, importConfig, exportProjects };
}
