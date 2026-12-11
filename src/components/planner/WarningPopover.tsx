import { useEffect, useId, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import type { ItemWarning } from '../../core/geometry';
import {
  insideFit,
  otherToMove,
  tooBigText,
  type InsideFit,
  type WarningFix,
} from '../../lib/warningFixes';
import type { Item, Plan, UnitSystem } from '../../types';
import { pieceName } from './PieceActions';

export type { WarningFix };

export interface WarningIssue {
  kind: 'outside' | 'door' | 'doorway' | 'overlap';
  /** One sentence that says what the badge means. */
  sentence: string;
  /** How it is fixed in place: brought inside its room, or moved to a clear spot. */
  fix: 'inside' | 'clear';
}

/** What a piece's warning means, one sentence per problem (outside first, as it is fixed first). */
export function warningIssues(w: ItemWarning | undefined): WarningIssue[] {
  if (!w) return [];
  const out: WarningIssue[] = [];
  if (w.outOfBounds) {
    out.push({
      kind: 'outside',
      sentence: 'This piece is partly outside the room.',
      fix: 'inside',
    });
  }
  if (w.blocksDoor) {
    out.push({ kind: 'door', sentence: "This piece is in the door's swing path.", fix: 'clear' });
  } else if (w.blocksDoorway) {
    out.push({ kind: 'doorway', sentence: 'This piece is standing in a doorway.', fix: 'clear' });
  }
  if (w.collision) {
    out.push({ kind: 'overlap', sentence: 'This piece overlaps another piece.', fix: 'clear' });
  }
  return out;
}

/**
 * The button for a fix: "Move inside", "Turn it 90°", "Change its size"; "Move it out of the way"
 * (a door) or "Move it to a free spot", which is "Move this one" beside "Move the other one".
 */
export const fixLabel = (fix: WarningFix, issues: WarningIssue[], other = false): string => {
  if (fix === 'inside') return 'Move inside';
  if (fix === 'rotate') return 'Turn it 90°';
  if (fix === 'resize') return 'Change its size';
  if (fix === 'other') return 'Move the other one';
  if (other) return 'Move this one';
  return issues.some((i) => i.kind === 'door' || i.kind === 'doorway')
    ? 'Move it out of the way'
    : 'Move it to a free spot';
};

/**
 * What a piece's warning explanation offers, worked out when it opens so each button is one that
 * works: for a piece outside its room, "Move inside" only if it fits as it is, else "Turn it 90°"
 * if that fits, else "Change its size" (with how much too big it is); for a door, doorway or
 * overlap, a move to a clear spot, and for an overlap also "Move the other one" (the piece it
 * overlaps most that is not locked).
 */
export function fixChoices(plan: Plan, item: Item, warning: ItemWarning | undefined) {
  const issues = warningIssues(warning);
  const inside = warning?.outOfBounds ? insideFit(plan, item) : null;
  const other = warning?.collision ? otherToMove(plan, item.id) : null;
  const fixes: WarningFix[] = [];
  if (issues.some((i) => i.fix === 'inside')) fixes.push(inside?.fix ?? 'inside');
  if (issues.some((i) => i.fix === 'clear')) fixes.push('clear');
  if (other) fixes.push('other');
  return { issues, inside, other, fixes };
}

/** "It is 8" wider than the room.": for a piece outside its room that a move cannot bring in. */
export const tooBigSentence = (fit: InsideFit | null | undefined, unitSystem: UnitSystem) =>
  fit && fit.fix !== 'inside' ? tooBigText(fit.tooBig, unitSystem) : '';

interface WarningPopoverProps {
  item: Item;
  warning: ItemWarning | undefined;
  /** The plan the piece is in: what each fix can do there. */
  plan: Plan;
  unitSystem: UnitSystem;
  /** Why the last fix did nothing (no free spot), if it did not. */
  failed?: string | null;
  onFix: (fix: WarningFix) => void;
  onClose: () => void;
  /** Mounted: the element, to bring it into view (phones: above the sheet). */
  onShown?: (el: HTMLElement) => void;
}

/**
 * Tapping a piece's warning badge: what the warning means in one sentence each, and a one-tap fix
 * (one undo step). Not modal: the plan stays usable; Escape or the close button dismiss it and
 * focus goes back to the badge.
 */
export function WarningPopover({
  item,
  warning,
  plan,
  unitSystem,
  failed,
  onFix,
  onClose,
  onShown,
}: WarningPopoverProps) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const { issues, inside, other, fixes } = useMemo(
    () => fixChoices(plan, item, warning),
    [plan, item, warning],
  );
  const tooBig = tooBigSentence(inside, unitSystem);
  const empty = issues.length === 0;
  useEffect(() => {
    if (empty) return;
    first.current?.focus({ preventScroll: true });
    if (ref.current) onShown?.(ref.current);
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (empty) return null;
  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      className="w-60 rounded-xl bg-white p-3 text-left shadow-xl ring-1 ring-slate-200 animate-fade-in"
      data-testid="warning-popover"
      data-draggable
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Arrows, R and Delete here are for these buttons, not the canvas shortcuts.
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h2 id={titleId} className="text-xs font-semibold text-slate-800">
          {pieceName(item)}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="-m-1 rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          aria-label="Close"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <ul className="mb-2 space-y-0.5 text-xs leading-snug text-slate-700">
        {issues.map((i) => (
          <li key={i.kind}>{i.sentence}</li>
        ))}
        {tooBig && <li data-testid="too-big">{tooBig}</li>}
      </ul>
      {failed && (
        <p className="mb-2 text-[11px] leading-snug text-amber-800" role="status">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {fixes.map((fix, n) => (
          <button
            key={fix}
            ref={n === 0 ? first : undefined}
            type="button"
            onClick={() => onFix(fix)}
            className="min-h-8 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700 focus-visible:ring-2 focus-visible:ring-indigo-300 outline-hidden"
            // Which piece moves, for screen readers: the visible words, then its name.
            aria-label={
              fix === 'other' && other ? `Move the other one (${pieceName(other)})` : undefined
            }
          >
            {fixLabel(fix, issues, !!other)}
          </button>
        ))}
      </div>
    </div>
  );
}
