import type { RefObject } from 'react';
import { ChevronLeft } from 'lucide-react';
import { rugSizes, rugSizeText, type RugSize } from '../../lib/rugs';
import type { UnitSystem } from '../../types';

/**
 * Add Item's Rug option: the common rug sizes in the plan's units (lib/rugs.ts), two to a row, and
 * "Custom size…", in place of the menu's list; the arrow goes back to the list.
 */
export function RugSizePicker({
  unitSystem,
  firstRef,
  labelId,
  onPick,
  onBack,
}: {
  unitSystem: UnitSystem;
  /** The first size, focused when the picker opens. */
  firstRef: RefObject<HTMLButtonElement | null>;
  labelId: string;
  onPick: (size: RugSize | 'custom') => void;
  onBack: () => void;
}) {
  return (
    <div role="group" aria-labelledby={labelId} data-testid="rug-sizes">
      <div className="flex items-center gap-1 pb-1">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
          aria-label="Back to the items"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>
        <span id={labelId} className="text-sm font-medium text-slate-800">
          Rug size
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {rugSizes(unitSystem).map((size, i) => (
          <button
            key={i}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            onClick={() => onPick(size)}
            className="min-h-9 px-2 rounded-lg border border-slate-200 text-sm text-slate-800 tabular-nums hover:border-emerald-300 hover:bg-emerald-50 transition-colors"
          >
            {rugSizeText(size, unitSystem)}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onPick('custom')}
        className="mt-1 w-full min-h-9 px-2 rounded-lg text-sm font-medium text-emerald-800 hover:bg-emerald-50 transition-colors"
      >
        Custom size…
      </button>
    </div>
  );
}
