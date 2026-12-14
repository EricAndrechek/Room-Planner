import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronRight, Plus, Sofa, Trash2 } from 'lucide-react';
import { glowClass, useCardHighlight, type CardRef } from '../../hooks/useCardHighlight';
import type { ItemWarning } from '../../core/geometry';
import { feetToDisplay } from '../../core/units';
import { PIECE_PRESETS, type PiecePreset } from '../../lib/edits';
import { rugSizes, rugSizeText, type RugSize } from '../../lib/rugs';
import type { Frame, PiecePatch } from '../../lib/plans';
import type { Id, Item, Selection, UnitSystem } from '../../types';
import { FurnitureCard } from './FurnitureCard';
import { RugSizePicker } from './RugSizePicker';
import { StepBody, StepHeader } from './StepHeader';
import type { InsideFit } from '../../lib/warningFixes';
import type { WarningFix } from './WarningPopover';
import { Tooltip } from './Tooltip';

/** The outline each "Add" choice draws next to its name (14 x 14). */
const PRESET_ICONS: Record<PiecePreset, string> = {
  new: 'M1.5 3.5h11v7h-11z',
  'l-sofa': 'M1.5 1.5h4v7h7v4h-11z',
  'round-table': 'M7 1.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11z',
  // A rug with its fringe at both ends.
  rug: 'M3.5 2.5h7v9h-7zM5 2.5v-1.5M7 2.5v-1.5M9 2.5v-1.5M5 11.5v1.5M7 11.5v1.5M9 11.5v1.5',
};

/**
 * "Add Item" adds a plain piece in one tap; the arrow beside it opens the starters with a shape
 * (and the plain piece again), each with its size, and Rug, whose sizes (RugSizePicker) take the
 * list's place.
 */
function AddItemMenu({
  unitSystem,
  onAdd,
}: {
  unitSystem: UnitSystem;
  onAdd: (preset?: PiecePreset, size?: RugSize | 'custom') => void;
}) {
  const [open, setOpenState] = useState(false);
  const [rugs, setRugs] = useState(false);
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => {
    setOpenState(next);
    setRugs(false);
  };
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // Going to the rug sizes and back keeps the focus in the menu.
  const rugButton = useRef<HTMLButtonElement>(null);
  const firstSize = useRef<HTMLButtonElement>(null);
  const shownRugs = useRef(false);
  useEffect(() => {
    if (rugs) firstSize.current?.focus();
    else if (shownRugs.current) rugButton.current?.focus();
    shownRugs.current = rugs;
  }, [rugs]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const len = (feet: number) => feetToDisplay(feet, unitSystem);
  const hint = (preset: PiecePreset) => {
    const p = PIECE_PRESETS[preset];
    if (preset === 'rug') {
      const sizes = rugSizes(unitSystem);
      return `${rugSizeText(sizes[0]!, unitSystem)} to ${rugSizeText(sizes.at(-1)!, unitSystem)}`;
    }
    return p.shape === 'ellipse' && p.width === p.depth
      ? `${len(p.width)} across`
      : `${len(p.width)} × ${len(p.depth)}`;
  };
  return (
    <div ref={wrap} className="relative flex">
      <button
        type="button"
        onClick={() => onAdd()}
        className="flex items-center gap-1 text-xs bg-emerald-50 text-emerald-800 hover:bg-emerald-100 pl-2 pr-1.5 py-1 rounded-l-sm font-medium transition-colors"
      >
        <Plus className="w-3 h-3" /> Add Item
      </button>
      <Tooltip text="Sofa, table, rug…" disabled={open}>
        <button
          ref={button}
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={`flex items-center justify-center text-emerald-800 w-6 min-h-6 rounded-r-sm border-l border-emerald-200 transition-colors ${open ? 'bg-emerald-100' : 'bg-emerald-50 hover:bg-emerald-100'}`}
          aria-label="More items to add"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          data-testid="add-item-more"
        >
          <ChevronDown className="w-3 h-3" aria-hidden="true" />
        </button>
      </Tooltip>
      {open && (
        <div
          id={panelId}
          className="absolute right-0 top-full mt-1 w-56 bg-white rounded-xl shadow-xl border border-slate-200 p-1.5 z-[60] animate-fade-in"
          data-testid="add-item-menu"
        >
          {rugs && (
            <RugSizePicker
              unitSystem={unitSystem}
              firstRef={firstSize}
              labelId={`${panelId}-rug`}
              onBack={() => setRugs(false)}
              onPick={(size) => {
                setOpen(false);
                onAdd('rug', size);
              }}
            />
          )}
          {(rugs ? [] : (Object.keys(PIECE_PRESETS) as PiecePreset[])).map((preset) => (
            <button
              key={preset}
              ref={preset === 'rug' ? rugButton : undefined}
              type="button"
              onClick={() => {
                if (preset === 'rug') return setRugs(true);
                setOpen(false);
                onAdd(preset);
              }}
              className="w-full flex items-start gap-2.5 p-2 rounded-lg hover:bg-slate-50 text-left transition-colors"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                className="mt-0.5 shrink-0 text-emerald-600"
                aria-hidden="true"
              >
                <path
                  d={PRESET_ICONS[preset]}
                  fill="currentColor"
                  fillOpacity={0.2}
                  stroke="currentColor"
                  strokeWidth={1.25}
                />
              </svg>
              <span className="flex-1">
                <span className="block text-sm font-medium text-slate-800">
                  {preset === 'new' ? 'New item' : PIECE_PRESETS[preset].label}
                </span>
                <span className="block text-[11px] text-slate-500">{hint(preset)}</span>
              </span>
              {preset === 'rug' && (
                <ChevronRight className="mt-1 w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface FurniturePanelProps {
  isActiveMode: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onActivate: () => void;
  items: Item[];
  warnings: Map<Id, ItemWarning>;
  selection: Selection | null;
  isMobile: boolean;
  colorPickerItemId: Id | null;
  /** The box each piece's position fields measure from (its room's, or the floor's). */
  frameOf: (item: Item) => Frame;
  /** Several rooms: the pieces grouped under their room's name (null: outside every room). */
  roomOf?: (item: Item) => string | null;
  /** The room names in plan order (the groups' order). */
  roomNames?: string[];
  unitSystem: UnitSystem;
  /** Add a piece: a plain one, or a starter with a shape, or a rug of a picked size (or custom). */
  onAddItem: (preset?: PiecePreset, size?: RugSize | 'custom') => void;
  /** Remove every piece of furniture (undoable). */
  onClearRoom: () => void;
  onSelectItem: (id: Id) => void;
  onChangeItem: (id: Id, patch: PiecePatch, commit?: boolean) => void;
  onCommit: () => void;
  onToggleLock: (id: Id) => void;
  onToggleVisibility: (id: Id) => void;
  onSetAside: (id: Id) => void;
  onDeleteItem: (id: Id) => void;
  onRotateItem: (id: Id) => void;
  onDuplicateItem: (id: Id) => void;
  /** A warning's fix, from its row on the card ("Move inside", "Move it out of the way"). */
  onFixWarning?: (id: Id, fix: WarningFix) => void;
  /** What brings a piece outside its room back in (asked only for a piece flagged outside). */
  insideFitOf?: (item: Item) => InsideFit | null;
  onToggleColorPicker: (id: Id) => void;
  onCloseColorPicker: () => void;
  /** The piece just added: its card is scrolled into view and briefly highlighted. */
  highlight?: CardRef | null;
  /** Which list shows: the pieces on the plan, or the ones set aside. */
  view: 'room' | 'aside';
  onViewChange: (view: 'room' | 'aside') => void;
  /** How many pieces are set aside (the toggle's count). */
  setAsideCount: number;
  /** The "Set aside" list (SetAsideList.tsx). */
  setAside: ReactNode;
  /** The "Set aside" tab (where the focus goes when its list empties). */
  setAsideTabRef?: RefObject<HTMLButtonElement | null>;
  /** "In the room", or "In the rooms" for several. */
  roomLabel?: string;
}

/**
 * The top of the Items step: which list shows, the pieces on the plan or the ones set aside, as two
 * tabs (arrow keys move between them).
 */
function ListToggle({
  view,
  onChange,
  placed,
  aside,
  roomLabel,
  asideRef,
  ids,
}: {
  view: 'room' | 'aside';
  onChange: (v: 'room' | 'aside') => void;
  placed: number;
  aside: number;
  roomLabel: string;
  asideRef?: RefObject<HTMLButtonElement | null>;
  ids: { room: string; aside: string; panel: string };
}) {
  const roomRef = useRef<HTMLButtonElement>(null);
  const tabs = [
    { value: 'room' as const, label: roomLabel, count: placed, id: ids.room, ref: roomRef },
    { value: 'aside' as const, label: 'Set aside', count: aside, id: ids.aside, ref: asideRef },
  ];
  // A piece just set aside: the count gives a short pulse so the eye finds where it went.
  const [pulse, setPulse] = useState(false);
  const last = useRef(aside);
  useEffect(() => {
    if (aside > last.current) {
      setPulse(true);
      const t = setTimeout(() => setPulse(false), 900);
      last.current = aside;
      return () => clearTimeout(t);
    }
    last.current = aside;
  }, [aside]);
  return (
    <div
      role="tablist"
      aria-label="Furniture lists"
      className="grid grid-cols-2 p-1 rounded-full bg-slate-100 ring-1 ring-inset ring-slate-200/70"
      data-testid="list-toggle"
    >
      {tabs.map((t, i) => {
        const on = view === t.value;
        return (
          <button
            key={t.value}
            ref={t.ref}
            id={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={ids.panel}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              e.stopPropagation();
              const next = tabs[(i + 1) % 2]!;
              onChange(next.value);
              requestAnimationFrame(() => document.getElementById(next.id)?.focus());
            }}
            className={`flex items-center justify-center gap-1.5 min-h-9 px-2 rounded-full text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-emerald-500 outline-hidden ${
              on ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600 hover:text-slate-800'
            }`}
            data-view={t.value}
          >
            <span className="truncate">{t.label}</span>
            <span
              className={`min-w-5 px-1.5 rounded-full text-[10px] leading-4 tabular-nums transition-transform ${
                on
                  ? 'bg-emerald-100 text-emerald-800'
                  : t.value === 'aside' && t.count
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-200 text-slate-600'
              } ${t.value === 'aside' && pulse ? 'scale-125' : ''}`}
              data-testid={t.value === 'aside' ? 'set-aside-count' : 'placed-count'}
            >
              {t.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Step 2 group in the sidebar: the furniture list. */
export function FurniturePanel(props: FurniturePanelProps) {
  const { isActiveMode, expanded, items } = props;
  const [confirmingClear, setConfirmingClear] = useState(false);
  const { register, isHighlighted } = useCardHighlight(props.highlight);
  const uid = useId();
  const ids = { room: `${uid}-room`, aside: `${uid}-aside`, panel: `${uid}-panel` };
  // Several rooms: the cards grouped under their room's name, in plan order of the rooms.
  const ordered: { item: Item; group?: string | null }[] = (() => {
    const roomOf = props.roomOf;
    if (!roomOf) return items.map((item) => ({ item }));
    const order = [...(props.roomNames ?? []), null];
    const sorted = [...items].sort((a, b) => order.indexOf(roomOf(a)) - order.indexOf(roomOf(b)));
    return sorted.map((item, i) => {
      const g = roomOf(item);
      return { item, group: i === 0 || roomOf(sorted[i - 1]!) !== g ? g : undefined };
    });
  })();
  return (
    <div
      className={`rounded-xl border-2 transition-all duration-300 ${
        isActiveMode ? 'border-emerald-200 bg-white shadow-xs' : 'border-slate-200 bg-slate-50'
      }`}
      data-step="furniture"
      data-ph="step-furniture"
    >
      <StepHeader
        isActive={isActiveMode}
        expanded={expanded}
        onToggleExpanded={props.onToggleExpanded}
        icon={<Sofa className="w-4 h-4" />}
        title="Furniture"
        summary={
          <>
            {items.length} item{items.length !== 1 ? 's' : ''}
          </>
        }
        activeIcon="bg-emerald-100 text-emerald-600"
        locked={false}
      />

      {!isActiveMode && expanded && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={props.onActivate}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-xs font-medium transition-colors"
          >
            <Sofa className="w-3 h-3" aria-hidden="true" />
            Switch to Furniture Mode
          </button>
        </div>
      )}

      {(isActiveMode || expanded) && (
        <StepBody
          isActive={isActiveMode}
          onActivate={props.onActivate}
          className="p-4 pt-2 space-y-4 border-t border-slate-100"
        >
          <ListToggle
            view={props.view}
            onChange={props.onViewChange}
            placed={items.length}
            aside={props.setAsideCount}
            roomLabel={props.roomLabel ?? 'In the room'}
            asideRef={props.setAsideTabRef}
            ids={ids}
          />
          <div
            id={ids.panel}
            role="tabpanel"
            aria-labelledby={props.view === 'room' ? ids.room : ids.aside}
            className="space-y-4"
          >
            {props.view === 'aside' ? (
              props.setAside
            ) : (
              <>
                <div className="flex justify-end items-center gap-2">
                  {confirmingClear ? (
                    <>
                      <span role="alert" className="text-xs text-slate-600 mr-auto">
                        Remove all {items.length} item{items.length !== 1 ? 's' : ''}?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          props.onClearRoom();
                          setConfirmingClear(false);
                        }}
                        className="text-xs bg-red-50 text-red-700 hover:bg-red-100 px-2 py-1 rounded-sm font-medium transition-colors"
                      >
                        Clear all
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingClear(false)}
                        className="text-xs text-slate-500 hover:bg-slate-100 px-2 py-1 rounded-sm font-medium transition-colors"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {items.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setConfirmingClear(true)}
                          className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 hover:bg-red-50 px-2 py-1 rounded-sm font-medium transition-colors"
                          title="Remove all furniture and start with an empty room (you can undo)"
                        >
                          <Trash2 className="w-3 h-3" /> Clear room
                        </button>
                      )}
                      <AddItemMenu unitSystem={props.unitSystem} onAdd={props.onAddItem} />
                    </>
                  )}
                </div>

                <div className="space-y-3">
                  {ordered.map(({ item, group }) => {
                    const card = { type: 'item', id: item.id } as const;
                    const lit = isHighlighted(card);
                    return (
                      <div key={item.id}>
                        {group !== undefined && (
                          <h3
                            className="flex items-center gap-2 mb-2 mt-1 text-xs font-semibold text-slate-600"
                            data-testid="room-group"
                          >
                            <span className="truncate">{group ?? 'Not in a room'}</span>
                            <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
                          </h3>
                        )}
                        <div
                          ref={register(card)}
                          className={`rounded-lg ${glowClass(lit, 'ring-emerald-300 ring-offset-2')}`}
                          data-highlighted={lit || undefined}
                        >
                          <FurnitureCard
                            item={item}
                            warning={props.warnings.get(item.id)}
                            isSelected={
                              props.selection?.type === 'item' && props.selection.id === item.id
                            }
                            isMobile={props.isMobile}
                            colorPickerOpen={props.colorPickerItemId === item.id}
                            frame={props.frameOf(item)}
                            unitSystem={props.unitSystem}
                            onSelect={props.onSelectItem}
                            onChange={props.onChangeItem}
                            onCommit={props.onCommit}
                            onToggleLock={props.onToggleLock}
                            onToggleVisibility={props.onToggleVisibility}
                            onSetAside={props.onSetAside}
                            onDelete={props.onDeleteItem}
                            onRotate={props.onRotateItem}
                            onDuplicate={props.onDuplicateItem}
                            onFixWarning={props.onFixWarning}
                            insideFit={
                              props.warnings.get(item.id)?.outOfBounds
                                ? props.insideFitOf?.(item)
                                : undefined
                            }
                            onToggleColorPicker={props.onToggleColorPicker}
                            onCloseColorPicker={props.onCloseColorPicker}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {/* People press the empty box itself: it adds an item, as "Add Item" does. */}
                  {items.length === 0 && (
                    <button
                      type="button"
                      onClick={() => props.onAddItem()}
                      className="w-full text-center py-6 text-slate-500 text-xs italic border-2 border-dashed border-slate-200 rounded-lg hover:border-emerald-300 hover:text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 outline-hidden transition-colors"
                      data-ph="furniture-empty"
                    >
                      {props.setAsideCount
                        ? 'Nothing on the plan. Add an item, or place one you set aside.'
                        : 'No furniture added. Click "Add Item" to start.'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </StepBody>
      )}
    </div>
  );
}
