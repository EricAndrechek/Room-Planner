import { useEffect, useMemo } from 'react';
import type { ItemWarning } from '../core/geometry';
import { analyticsAllowed, setPageProps } from '../lib/analytics';
import { visitProps, warningCounts } from '../lib/insights';
import type { StorageLike } from '../lib/storage';

/** The dialog in front, if any: Share, Export, My Floor Plans, Shortcuts, a warning's explanation. */
export type OpenDialog = 'share' | 'export' | 'files' | 'shortcuts' | 'warning' | 'none';

/** What is selected: a piece, a door, a window, a room corner (room setup), or nothing. */
export type SelectionType = 'piece' | 'door' | 'window' | 'corner' | 'none';

export interface ScreenState {
  /** The step's view: the room, the pieces on the plan, or the ones set aside. */
  activeStep: 'room' | 'furniture' | 'set_aside';
  openDialog: OpenDialog;
  /** Phones: how far the editor sheet is open (null on wide screens). */
  sheetDetent: string | null;
  selectionType: SelectionType;
  /** Rooms on the plan. */
  rooms: number;
  /** Pieces on the plan (not set aside). */
  pieces: number;
  /** Every shown piece's warnings (`itemWarnings`). */
  warnings: ReadonlyMap<string, ItemWarning>;
  /**
   * A drag, a rotation or an edit is in progress (`History.dirty`, or a piece's drag frame): its
   * frames change the plan, so wait for it to end.
   */
  moving: boolean;
  /** Nothing was stored when the planner started (PersistedState.firstVisit). */
  firstVisit: boolean;
  storage: StorageLike;
}

/** Worked out once per page: the second call would see the day the first one recorded. */
let visit: ReturnType<typeof visitProps> | null = null;

/**
 * The screen every later event on this page happened on, as the page's own properties
 * (lib/analytics.ts `setPageProps`, in memory only): the step, the dialog in front, the sheet's
 * height, what kind of thing is selected, how many rooms, pieces and warnings the plan has, and how
 * recently this device visited. Counts and enums only. Set when a value changes, and not during a
 * drag or an edit in progress (its frames change the plan): once it ends.
 */
export function useScreenState(s: ScreenState): void {
  const { activeStep, openDialog, sheetDetent, selectionType, rooms, pieces, moving, firstVisit } =
    s;
  const counts = useMemo(() => warningCounts(s.warnings), [s.warnings]);
  const { warnings_open, warnings_outside, warnings_overlap, warnings_door, warnings_doorway } =
    counts;
  const { storage } = s;
  useEffect(() => {
    // Opted out or Do Not Track: no events, so nothing is recorded about the visit either.
    if (!analyticsAllowed()) return;
    visit ??= visitProps(storage, { firstVisit });
    setPageProps(visit);
  }, [storage, firstVisit]);
  useEffect(() => {
    if (moving) return;
    setPageProps({
      active_step: activeStep,
      open_dialog: openDialog,
      sheet_detent: sheetDetent,
      selection_type: selectionType,
      rooms_on_plan: rooms,
      pieces_on_plan: pieces,
      warnings_open,
      warnings_outside,
      warnings_overlap,
      warnings_door,
      warnings_doorway,
    });
  }, [
    moving,
    activeStep,
    openDialog,
    sheetDetent,
    selectionType,
    rooms,
    pieces,
    warnings_open,
    warnings_outside,
    warnings_overlap,
    warnings_door,
    warnings_doorway,
  ]);
}
