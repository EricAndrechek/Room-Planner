import { memo, useId, useRef } from 'react';
import { AlertTriangle, DoorOpen, EyeOff, Lock, Unlock } from 'lucide-react';
import { migrateColor } from '../../core/colors';
import { normalizeDegrees, warningText, type ItemWarning } from '../../core/geometry';
import { clamp } from '../../core/units';
import { boxOf, doorBlockText, type Frame, type PiecePatch } from '../../lib/plans';
import type { Id, Item, UnitSystem } from '../../types';
import { ColorPicker } from './ColorPicker';
import { DimensionInput } from './DimensionInput';
import { PieceMenu } from './PieceActions';
import { PieceShapeFields } from './PieceShapeFields';
import { Tooltip } from './Tooltip';
import { useSelectOnFocus } from '../../hooks/useSelectOnFocus';
import type { InsideFit } from '../../lib/warningFixes';
import { fixLabel, tooBigSentence, warningIssues, type WarningFix } from './WarningPopover';

interface FurnitureCardProps {
  item: Item;
  warning: ItemWarning | undefined;
  isSelected: boolean;
  isMobile: boolean;
  colorPickerOpen: boolean;
  /** The box the position fields measure from (the piece's room, or the floor). */
  frame: Frame;
  unitSystem: UnitSystem;
  onSelect: (id: Id) => void;
  /** `commit: false` for keystroke-level edits that are committed on blur. */
  onChange: (id: Id, patch: PiecePatch, commit?: boolean) => void;
  onCommit: () => void;
  onToggleLock: (id: Id) => void;
  onToggleVisibility: (id: Id) => void;
  onSetAside: (id: Id) => void;
  onDelete: (id: Id) => void;
  onRotate: (id: Id) => void;
  onDuplicate: (id: Id) => void;
  /** Fix a warning in place (one undo step). */
  onFixWarning?: (id: Id, fix: WarningFix) => void;
  /** For a piece outside its room: what brings it in (a move, a quarter turn, or a new size). */
  insideFit?: InsideFit | null;
  onToggleColorPicker: (id: Id) => void;
  onCloseColorPicker: () => void;
}

/**
 * A piece may be bigger than its room (it is drawn, and flagged as outside the room), up to a
 * sanity limit; positions past the far wall go to the far wall.
 */
const BIGGER_THAN_ROOM = {
  upTo: 100,
  note: 'Bigger than the room: it shows as outside the room',
};
const POSITION_CLAMP = { max: 'as far as it fits in the room', min: 'against the wall' };

/**
 * A furniture entry in the sidebar: label, color, lock/visibility, shape, size, position and
 * rotation.
 */

export const FurnitureCard = memo(function FurnitureCard({
  item,
  warning,
  isSelected,
  isMobile,
  colorPickerOpen,
  frame,
  unitSystem,
  onSelect,
  onChange,
  onCommit,
  onToggleLock,
  onToggleVisibility,
  onSetAside,
  onDelete,
  onRotate,
  onDuplicate,
  onFixWarning,
  insideFit,
  onToggleColorPicker,
  onCloseColorPicker,
}: FurnitureCardProps) {
  const colorButtonRef = useRef<HTMLButtonElement>(null);
  const selectName = useSelectOnFocus();
  // Unique per card: the visible labels point at their inputs.
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const isItemLocked = !!item.locked;
  const hidden = !!item.hidden;
  const box = boxOf(item);
  const hasWarning = !hidden && !!warning && (warning.outOfBounds || warning.collision);
  const text = warning ? warningText(warning) : '';
  const doorBlock =
    !hidden && warning && (warning.blocksDoor || warning.blocksDoorway)
      ? doorBlockText({ door: !!warning.blocksDoor, doorway: !!warning.blocksDoorway })
      : '';
  const color = migrateColor(item.color);
  const tooBig = warning?.outOfBounds ? tooBigSentence(insideFit, unitSystem) : '';
  /** The warning's fix, on its row: says what it does, with the piece's name for screen readers. */
  const fixButton = (fix: WarningFix, tone: string) =>
    onFixWarning &&
    !isItemLocked && (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onFixWarning(item.id, fix);
        }}
        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-sm border bg-white transition-colors ${tone}`}
        aria-label={`${fixLabel(fix, warningIssues(warning))}: ${item.label}`}
      >
        {fixLabel(fix, warningIssues(warning))}
      </button>
    );

  return (
    <div
      className={`p-3 bg-white rounded-lg border transition-all duration-200 cursor-pointer hover:border-emerald-300 ${hidden ? 'opacity-60 border-dashed' : 'border-slate-200'} ${isSelected ? 'ring-2 ring-emerald-500' : ''} ${isItemLocked ? 'bg-slate-50' : ''} ${hasWarning ? 'border-red-300 bg-red-50/50' : ''} overflow-hidden`}
      onClick={() => onSelect(item.id)}
      data-testid="furniture-card"
      data-card-id={item.id}
    >
      <div className="flex justify-between items-center mb-3 gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0 relative">
          {hasWarning && (
            <div
              className="w-5 h-5 bg-red-100 rounded-sm flex items-center justify-center shrink-0"
              title={text}
            >
              <AlertTriangle className="w-3 h-3 text-red-500" />
            </div>
          )}
          {isItemLocked && !hasWarning && (
            <div
              className="w-5 h-5 bg-amber-100 rounded-sm flex items-center justify-center shrink-0"
              title="Locked"
            >
              <Lock className="w-3 h-3 text-amber-600" />
            </div>
          )}
          <button
            type="button"
            ref={colorButtonRef}
            onClick={(e) => {
              e.stopPropagation();
              if (!isItemLocked) onToggleColorPicker(item.id);
            }}
            className={`w-6 h-6 rounded-full border-2 border-slate-300 transition-colors shrink-0 ${isItemLocked ? 'cursor-not-allowed opacity-60' : 'hover:border-emerald-500 cursor-pointer'}`}
            style={{ backgroundColor: color }}
            aria-label="Change item color"
            data-color-button
            disabled={isItemLocked}
          />
          {!isMobile && colorPickerOpen && !isItemLocked && (
            <ColorPicker
              currentColor={color}
              onChange={(c) => onChange(item.id, { color: c })}
              onClose={onCloseColorPicker}
              triggerRef={colorButtonRef}
            />
          )}
          <input
            value={item.label}
            onChange={(e) => onChange(item.id, { label: e.target.value }, false)}
            onBlur={onCommit}
            onMouseDown={selectName.onMouseDown}
            onMouseUp={selectName.onMouseUp}
            onFocus={selectName.onFocus}
            onClick={(e) => {
              e.stopPropagation();
              selectName.onClick(e);
            }}
            className={`bg-transparent font-medium text-slate-700 border-b border-transparent outline-hidden min-w-0 flex-1 text-sm truncate ${isItemLocked ? 'cursor-not-allowed' : 'hover:border-slate-300 focus:border-emerald-500'}`}
            aria-label="Item label"
            readOnly={isItemLocked}
          />
        </div>
        <div className="flex items-center shrink-0">
          <Tooltip text={isItemLocked ? 'Unlock' : 'Lock'}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleLock(item.id);
              }}
              className={`p-1.5 rounded-sm transition-colors flex items-center justify-center ${isItemLocked ? 'text-amber-600 bg-amber-50 hover:bg-amber-100' : 'text-slate-500 hover:text-amber-600 hover:bg-amber-50'}`}
              aria-label={isItemLocked ? `Unlock ${item.label}` : `Lock ${item.label}`}
            >
              {isItemLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            </button>
          </Tooltip>
          {/* Set aside replaced hiding (PR 8): only a piece hidden before can be shown again. */}
          {hidden && (
            <Tooltip text="Show">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleVisibility(item.id);
                }}
                className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-sm transition-colors flex items-center justify-center"
                aria-label={`Show ${item.label}`}
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          <PieceMenu
            item={item}
            onRotate={() => onRotate(item.id)}
            onDuplicate={() => onDuplicate(item.id)}
            onSetAside={() => onSetAside(item.id)}
            onDelete={() => onDelete(item.id)}
          />
        </div>
      </div>

      {hasWarning && (
        <div className="mb-2 py-1.5 px-2 bg-red-50 border border-red-200 rounded-sm flex items-center justify-center gap-2 flex-wrap">
          <p className="text-[10px] text-red-700 flex items-center justify-center gap-1">
            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
            {text}
          </p>
          {fixButton(
            warning?.outOfBounds ? (insideFit?.fix ?? 'inside') : 'clear',
            'text-red-800 border-red-300 hover:bg-red-100',
          )}
          {tooBig && (
            <p className="w-full text-center text-[10px] text-red-700" data-testid="card-too-big">
              {tooBig}
            </p>
          )}
        </div>
      )}

      {doorBlock && (
        <div className="mb-2 py-1.5 px-2 bg-amber-50 border border-amber-300 rounded-sm flex items-center justify-center gap-2 flex-wrap">
          <p
            className="text-[10px] text-amber-900 flex items-center justify-center gap-1"
            data-testid="card-door-block"
          >
            <DoorOpen className="w-3 h-3" aria-hidden="true" />
            {doorBlock}
          </p>
          {!hasWarning && fixButton('clear', 'text-amber-900 border-amber-400 hover:bg-amber-100')}
        </div>
      )}

      {isItemLocked ? (
        <div className="py-3 px-2 bg-amber-50 border border-amber-200 rounded-lg text-center">
          <p className="text-xs text-amber-700 flex items-center justify-center gap-1.5">
            <Lock className="w-3 h-3" />
            Position and size locked
          </p>
          <p className="text-[10px] text-amber-800 mt-1">Click the lock icon to unlock</p>
        </div>
      ) : (
        <>
          <PieceShapeFields item={item} unitSystem={unitSystem} onChange={onChange} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={fieldId('width')} className="text-[10px] text-slate-500">
                Width
              </label>
              <DimensionInput
                value={item.width}
                onChange={(val) => onChange(item.id, { width: val })}
                className="w-full p-1.5 text-xs border border-slate-200 rounded-sm"
                min={0.1}
                max={frame.width}
                allowAbove={BIGGER_THAN_ROOM}
                label={`Width of ${item.label}`}
                field="item-width"
                id={fieldId('width')}
                next={fieldId('depth')}
                unitSystem={unitSystem}
              />
            </div>
            <div>
              <label htmlFor={fieldId('depth')} className="text-[10px] text-slate-500">
                Depth
              </label>
              <DimensionInput
                value={item.depth}
                onChange={(val) => onChange(item.id, { depth: val })}
                className="w-full p-1.5 text-xs border border-slate-200 rounded-sm"
                min={0.1}
                max={frame.height}
                allowAbove={BIGGER_THAN_ROOM}
                label={`Depth of ${item.label}`}
                field="item-depth"
                id={fieldId('depth')}
                unitSystem={unitSystem}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-3">
            <div>
              <label htmlFor={fieldId('x')} className="text-[10px] text-slate-500">
                X Position
              </label>
              <DimensionInput
                value={box.x - frame.left}
                onChange={(val) =>
                  onChange(item.id, {
                    x: frame.left + clamp(val, 0, frame.width - item.width),
                  })
                }
                className="w-full p-1.5 text-xs border border-slate-200 rounded-sm"
                min={0}
                max={frame.width - item.width}
                clamp={POSITION_CLAMP}
                label={`X position of ${item.label}`}
                field="item-x"
                id={fieldId('x')}
                next={fieldId('y')}
                unitSystem={unitSystem}
              />
            </div>
            <div>
              <label htmlFor={fieldId('y')} className="text-[10px] text-slate-500">
                Y Position
              </label>
              <DimensionInput
                value={box.y - frame.top}
                onChange={(val) =>
                  onChange(item.id, {
                    y: frame.top + clamp(val, 0, frame.height - item.depth),
                  })
                }
                className="w-full p-1.5 text-xs border border-slate-200 rounded-sm"
                min={0}
                max={frame.height - item.depth}
                clamp={POSITION_CLAMP}
                label={`Y position of ${item.label}`}
                field="item-y"
                id={fieldId('y')}
                unitSystem={unitSystem}
              />
            </div>
            <div>
              <label htmlFor={fieldId('rotation')} className="text-[10px] text-slate-500">
                Rotation °
              </label>
              <input
                id={fieldId('rotation')}
                type="number"
                value={Math.round(normalizeDegrees(box.rotation))}
                onChange={(e) =>
                  onChange(item.id, { rotation: parseFloat(e.target.value) || 0 }, false)
                }
                onBlur={onCommit}
                className="w-full p-1.5 text-xs border border-slate-200 rounded-sm focus:ring-2 focus:ring-emerald-500 outline-hidden"
                min={0}
                max={360}
                step={1}
                aria-label={`Rotation of ${item.label}`}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
});
