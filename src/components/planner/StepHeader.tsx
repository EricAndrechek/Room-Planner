import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp, Lock } from 'lucide-react';

interface StepHeaderProps {
  /** This step is the current mode: its section is always open and the header is just a label. */
  isActive: boolean;
  /** Inactive only: whether the (locked) section is shown. */
  expanded: boolean;
  onToggleExpanded: () => void;
  icon: ReactNode;
  title: string;
  summary: ReactNode;
  /** Icon tile colors while active, e.g. `bg-indigo-100 text-indigo-600`. */
  activeIcon: string;
  /** Inactive only: say the section is locked (its controls are, until the step is picked). */
  locked?: boolean;
}

/**
 * Header of a sidebar step (Room Setup, Furniture). While the step is inactive it is a button that
 * shows or hides the section. While active there is nothing to press, so it is a plain heading
 * with no status label or other affordance (an "Editing" label there drew clicks).
 */
export function StepHeader(p: StepHeaderProps) {
  const body = (
    <div className="flex items-center gap-2">
      <div
        className={`p-1.5 rounded-lg ${p.isActive ? p.activeIcon : 'bg-slate-200 text-slate-500'}`}
      >
        {p.icon}
      </div>
      <div className="text-left">
        <span className="text-sm font-semibold text-slate-700 block">{p.title}</span>
        <span className="text-[10px] text-slate-600">{p.summary}</span>
      </div>
    </div>
  );
  if (p.isActive) {
    // Phones: hidden, the sheet's summary line and the step buttons above already say it (and the
    // step's own controls start higher on a half-open sheet).
    return (
      <div
        className="w-full flex items-center justify-between p-3 rounded-t-xl max-md:hidden"
        data-testid="step-header"
        data-ph="step-header"
      >
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={p.onToggleExpanded}
      className="w-full flex items-center justify-between p-3 cursor-pointer hover:bg-slate-100 rounded-t-xl transition-colors"
      aria-expanded={p.expanded}
      data-testid="step-header"
      data-ph="step-header"
    >
      {body}
      <div className="flex items-center gap-2">
        {p.locked !== false && (
          <span className="text-[10px] text-slate-600 flex items-center gap-1">
            <Lock className="w-3 h-3" /> Locked
          </span>
        )}
        {p.expanded ? (
          <ChevronUp className="w-4 h-4 text-slate-500" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-500" />
        )}
      </div>
    </button>
  );
}

interface StepBodyProps {
  isActive: boolean;
  /** Pick this step (the same as its Switch to … Mode button). */
  onActivate: () => void;
  /** Classes of the section body (padding, spacing). */
  className: string;
  children: ReactNode;
}

/**
 * Body of a sidebar step. While the step is not the current one its fields are shown dimmed and
 * inert, and pressing anywhere on them picks the step: people pressed the dimmed room fields in
 * Furniture again and again (dead clicks) before finding the button or the tab. Keyboard and
 * screen-reader users have the Switch button above it, so the wrapper is not a second control.
 * The wrapper is always there so that switching steps does not remount the fields.
 */
export function StepBody(p: StepBodyProps) {
  return (
    <div
      onClick={p.isActive ? undefined : p.onActivate}
      className={p.isActive ? undefined : 'cursor-pointer'}
      data-testid={p.isActive ? undefined : 'locked-step-body'}
    >
      <div
        className={`${p.className} ${p.isActive ? '' : 'opacity-60 pointer-events-none'}`}
        inert={!p.isActive}
      >
        {p.children}
      </div>
    </div>
  );
}
