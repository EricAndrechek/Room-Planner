import { useState } from 'react';
import {
  CheckSquare,
  Copy as CopyIcon,
  Edit3,
  FileDown,
  FileText,
  FileUp,
  FolderOpen,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { feetToDisplay } from '../../core/units';
import { mainRoom, roomSize } from '../../lib/plans';
import type { LockedProject, Project, UnitSystem } from '../../types';
import type { NewPlanStart } from '../../hooks/useProjectActions';
import { useSelectOnFocus } from '../../hooks/useSelectOnFocus';
import { NewerPlanError } from '../../lib/planVersion';
import { Modal } from './Modal';
import { newPlanChoices } from './NewPlanMenu';
import { Tooltip } from './Tooltip';

interface FileBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: Project[];
  /** Saved plans this build cannot open (made by a newer Room Planner): listed only. */
  locked?: LockedProject[];
  currentProjectId: string | null;
  unitSystem: UnitSystem;
  /** Start a new plan (from the sample, or blank); the current one stays in the list. */
  onNew: (start: NewPlanStart) => void;
  onOpen: (project: Project) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onExport: (ids: string[]) => void;
  /** Returns the number of imported plans; throws on invalid input. */
  onImport: (text: string) => number;
  onSaveCurrent: () => void;
}

/** "My Floor Plans": open, rename, duplicate, delete, export and import saved plans. */
export function FileBrowserModal(props: FileBrowserModalProps) {
  const { isOpen, projects, currentProjectId, unitSystem } = props;
  const locked = props.locked ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const selectName = useSelectOnFocus();
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');

  // Drop selections of plans that no longer exist.
  const selectedIds = selected.filter((id) => projects.some((p) => p.id === id));

  const close = () => {
    setSelected([]);
    setEditing(null);
    props.onClose();
  };

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const selectAll = () =>
    setSelected(selectedIds.length === projects.length ? [] : projects.map((p) => p.id));

  const finishRename = (save: boolean) => {
    if (save && editing && editing.name.trim()) props.onRename(editing.id, editing.name);
    setEditing(null);
  };

  const handleImport = () => {
    try {
      const count = props.onImport(importText);
      if (count > 0) setImportText('');
      setImportError('');
    } catch (err) {
      setImportError(
        err instanceof NewerPlanError
          ? err.message
          : 'Invalid file format. Please check your JSON.',
      );
    }
  };

  return (
    // A name being typed, or a plan pasted to import, is kept: a tap outside does not close it.
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="My Floor Plans"
      keepOpen={editing !== null || !!importText}
    >
      <div className="space-y-4">
        {/* Action Bar */}
        <div className="flex flex-wrap gap-2 pb-3 border-b border-slate-200">
          {newPlanChoices(unitSystem).map(({ start, label, hint }) => (
            <button
              key={start}
              type="button"
              onClick={() => props.onNew(start)}
              title={`${hint}. Your current plan stays in this list.`}
              className={
                start === 'sample'
                  ? 'flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-medium transition-colors'
                  : 'flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium transition-colors'
              }
            >
              {start === 'sample' && <Plus className="w-3.5 h-3.5" />} {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              if (selectedIds.length > 0) props.onExport(selectedIds);
              else if (currentProjectId) props.onExport([currentProjectId]);
            }}
            disabled={selectedIds.length === 0 && !currentProjectId}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileDown className="w-3.5 h-3.5" /> Export{' '}
            {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
          </button>
          {selectedIds.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => props.onDuplicate(selectedIds)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium transition-colors"
              >
                <CopyIcon className="w-3.5 h-3.5" /> Duplicate ({selectedIds.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirm(`Delete ${selectedIds.length} project(s)?`)) {
                    props.onDelete(selectedIds);
                    setSelected([]);
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 border border-red-200 hover:bg-red-100 text-red-600 rounded-lg text-xs font-medium transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete ({selectedIds.length})
              </button>
            </>
          )}
        </div>

        {projects.length > 0 && (
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={selectAll}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-700"
            >
              {selectedIds.length === projects.length ? (
                <>
                  <CheckSquare className="w-3.5 h-3.5" /> Deselect All
                </>
              ) : (
                <>
                  <Square className="w-3.5 h-3.5" /> Select All
                </>
              )}
            </button>
            <span className="text-xs text-slate-500">
              {projects.length} plan{projects.length !== 1 ? 's' : ''}
            </span>
          </div>
        )}

        {/* Project List */}
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {projects.length === 0 && locked.length === 0 ? (
            <div className="text-center py-8 text-slate-500">
              <FileText className="w-10 h-10 mx-auto mb-2 opacity-50" />
              <p className="text-sm">No saved floor plans yet</p>
              <p className="text-xs mt-1">Save your current plan or create a new one</p>
            </div>
          ) : (
            projects.map((project) => {
              const isSelected = selectedIds.includes(project.id);
              const isEditing = editing?.id === project.id;
              const name = project.plan.name;
              const size = roomSize(mainRoom(project.plan));
              return (
                <div
                  key={project.id}
                  // Phones: the actions wrap under the name rather than squeezing it to nothing.
                  className={`flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 p-3 rounded-lg border transition-all cursor-pointer ${
                    project.id === currentProjectId
                      ? 'border-indigo-300 bg-indigo-50'
                      : isSelected
                        ? 'border-slate-300 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                  onClick={() => !isEditing && toggle(project.id)}
                  data-testid="project-row"
                >
                  <div className="shrink-0">
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 text-indigo-600" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-500" />
                    )}
                  </div>

                  <div className="flex-1 min-w-[9rem]">
                    {isEditing ? (
                      <input
                        type="text"
                        value={editing.name}
                        onChange={(e) => setEditing({ id: project.id, name: e.target.value })}
                        onMouseDown={selectName.onMouseDown}
                        onMouseUp={selectName.onMouseUp}
                        onFocus={selectName.onFocus}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') finishRename(true);
                          else if (e.key === 'Escape') finishRename(false);
                        }}
                        onBlur={() => finishRename(true)}
                        className="w-full px-2 py-1 text-sm border border-indigo-300 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                        aria-label="Floor plan name"
                        autoFocus
                        onClick={(e) => {
                          e.stopPropagation();
                          selectName.onClick(e);
                        }}
                      />
                    ) : (
                      <>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-slate-800 truncate min-w-0">
                            {name}
                          </span>
                          {project.id === currentProjectId && (
                            <span className="shrink-0 text-[10px] bg-indigo-100 text-indigo-600 px-1.5 py-0.5 rounded-sm font-medium">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          <span translate="no">
                            {`${feetToDisplay(size.width, unitSystem)} × ${feetToDisplay(size.height, unitSystem)}`}
                          </span>
                          <span className="mx-1">•</span>
                          <span>{new Date(project.updatedAt).toLocaleDateString()}</span>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0 ml-auto">
                    <Tooltip text="Open">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onOpen(project);
                          setSelected([]);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-sm text-slate-500 hover:text-indigo-600 transition-colors"
                        aria-label={`Open ${name}`}
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    </Tooltip>
                    <Tooltip text="Rename">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditing({ id: project.id, name });
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-sm text-slate-500 hover:text-slate-700 transition-colors"
                        aria-label={`Rename ${name}`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    </Tooltip>
                    <Tooltip text="Duplicate">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDuplicate([project.id]);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-sm text-slate-500 hover:text-slate-700 transition-colors"
                        aria-label={`Duplicate ${name}`}
                      >
                        <CopyIcon className="w-4 h-4" />
                      </button>
                    </Tooltip>
                    <Tooltip text="Delete">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm(`Delete "${name}"?`)) props.onDelete([project.id]);
                        }}
                        className="p-1.5 hover:bg-red-50 rounded-sm text-slate-500 hover:text-red-600 transition-colors"
                        aria-label={`Delete ${name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              );
            })
          )}
          {locked.map((plan, i) => (
            // A plan saved by a newer Room Planner: kept exactly as it is, opened after an update.
            <div
              key={plan.id ?? `locked-${i}`}
              className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 p-3 rounded-lg border border-dashed border-slate-300 bg-slate-50"
              data-testid="locked-project-row"
            >
              <div className="flex-1 min-w-[9rem]">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-600 truncate min-w-0">
                    {plan.name}
                  </span>
                  <span className="shrink-0 text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-sm font-medium">
                    Needs update
                  </span>
                </div>
                <div className="text-[10px] text-slate-600 mt-0.5">
                  Saved by a newer version of Room Planner. Update the app to open it.
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Import Section */}
        <div className="pt-3 border-t border-slate-200">
          <label
            className="text-sm font-medium text-slate-700 mb-2 flex items-center gap-2"
            htmlFor="import-plans"
          >
            <FileUp className="w-4 h-4" /> Import Floor Plan(s)
          </label>
          <textarea
            id="import-plans"
            placeholder="Paste exported JSON here to import floor plan(s)..."
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportError('');
            }}
            className="ph-no-capture w-full h-20 bg-white border border-slate-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500 rounded-lg p-2 text-xs font-mono mb-2 outline-hidden resize-none"
          />
          {importError && <p className="text-xs text-red-500 mb-2">{importError}</p>}
          <button
            type="button"
            onClick={handleImport}
            disabled={!importText.trim()}
            className="w-full py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            Import
          </button>
        </div>

        {currentProjectId && (
          <div className="pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={props.onSaveCurrent}
              className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              Save Current Plan
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
