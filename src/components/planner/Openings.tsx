import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { DOOR_TYPES, PIXELS_PER_UNIT } from '../../lib/constants';
import { SWING_ARC_STROKE, doorStyles, doorSvg, windowStyles } from './openingStyles';
import { feetToDisplay } from '../../core/units';
import { wallLength } from '../../core/geometry/walls';
import { openingPlace, positionCorners, roomSize, theWall } from '../../lib/plans';
import type { Opening, Room, UnitSystem } from '../../types';

interface OpeningProps {
  opening: Opening;
  room: Room;
  isActive: boolean;
  /** Doors/windows are locked (no handle) while arranging furniture. */
  isLocked: boolean;
  unitSystem: UnitSystem;
  /** Canvas zoom; handles are enlarged so they stay at least 24 CSS px on screen. */
  zoom: number;
  /** Keyboard focus selects the opening (mirrors a pointer press). */
  onSelect: () => void;
  onHandlePointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

/** Minimum on-screen handle size (WCAG 2.5.8 target size). */
const MIN_HANDLE_PX = 24;
/** Touch screens: the hit area around a handle (`.touch-hit`), on screen. */
const TOUCH_TARGET_PX = 44;
const handleScale = (handle: { width?: unknown }, zoom: number) => {
  const size = typeof handle.width === 'number' ? handle.width : MIN_HANDLE_PX;
  const scale = Math.max(1, MIN_HANDLE_PX / (size * zoom));
  return {
    transform: `scale(${scale})`,
    // In the handle's own (scaled) pixels, so the touch hit area is 44 screen px at any zoom.
    '--hit': `${TOUCH_TARGET_PX / (scale * zoom)}px`,
  } as CSSProperties;
};

/** What a handle says: the opening's size and wall, and how far it is from both ends of the wall. */
const handleLabel = (kind: 'Door' | 'Window', room: Room, o: Opening, unitSystem: UnitSystem) => {
  const { wall, position, width } = openingPlace(room, o);
  const type = kind === 'Door' ? o.type : undefined;
  const { from, to } = positionCorners(room, wall);
  const rest = Math.max(0, wallLength(room, wall) - position - width);
  const show = (feet: number) => feetToDisplay(feet, unitSystem);
  return `${kind} handle${type ? ` (${DOOR_TYPES.find((t) => t.value === type)?.label ?? type})` : ''}, ${show(width)} wide on ${theWall(room, wall)}, ${show(position)} from its ${from} corner and ${show(rest)} from its ${to} corner. Arrow keys slide it.`;
};

export function DoorShape({
  opening: door,
  room,
  isActive,
  isLocked,
  unitSystem,
  zoom,
  onSelect,
  onHandlePointerDown,
  highlight = false,
}: OpeningProps & { highlight?: boolean }) {
  const s = doorStyles(door, room);
  const d = doorSvg(door, room);
  const size = roomSize(room);
  return (
    <>
      <div style={s.gap} />
      {/* Architectural jamb lines showing the wall break */}
      <div style={s.jamb1} />
      <div style={s.jamb2} />
      {/* The door itself (leaves, arcs, panels, pocket), drawn from the shared door geometry. */}
      <svg
        className="absolute left-0 top-0 overflow-visible pointer-events-none"
        width={size.width * PIXELS_PER_UNIT}
        height={size.height * PIXELS_PER_UNIT}
        aria-hidden="true"
        data-door-swing
        data-door-type={door.type || 'swing-in'}
        data-blocked={highlight ? 'true' : undefined}
      >
        {highlight && (
          // A piece is being moved into this door's way: show the area it needs.
          <g
            fill="#f59e0b"
            fillOpacity={0.22}
            stroke="#d97706"
            strokeWidth={1.5}
            strokeDasharray="5 3"
          >
            {d.clearance.map((c, i) => (
              <path key={i} d={c} />
            ))}
            <path d={d.doorway} fillOpacity={0.12} />
          </g>
        )}
        <g opacity={0.5}>
          {d.arcs.map((a, i) => (
            <path key={i} d={a} fill="none" {...SWING_ARC_STROKE} />
          ))}
        </g>
        {d.panels.map((p, i) => (
          <path key={i} d={p} fill="#cbd5e1" stroke="#64748b" strokeWidth={1} />
        ))}
        {d.pocket && (
          // A light dashed line along the (dark) wall: the cavity the door slides into.
          <path d={d.pocket} stroke="#e2e8f0" strokeWidth={2} strokeDasharray="5 3" />
        )}
      </svg>
      {!isLocked && (
        <div
          style={{ ...s.handle, ...handleScale(s.handle, zoom), touchAction: 'none' }}
          className={`touch-hit rounded-full transition-all ${isActive ? 'bg-indigo-500 ring-2 ring-indigo-300' : 'bg-slate-400 hover:bg-indigo-400'}`}
          onPointerDown={onHandlePointerDown}
          onFocus={onSelect}
          title="Drag to reposition door"
          data-opening-id={door.id}
          data-ph="door-handle"
          role="button"
          tabIndex={0}
          aria-pressed={isActive}
          aria-label={handleLabel('Door', room, door, unitSystem)}
          data-draggable
        />
      )}
    </>
  );
}

export function WindowShape({
  opening: win,
  room,
  isActive,
  isLocked,
  unitSystem,
  zoom,
  onSelect,
  onHandlePointerDown,
}: OpeningProps) {
  const s = windowStyles(win, room);
  return (
    <>
      <div style={s.gap} />
      <div style={s.jamb1} />
      <div style={s.jamb2} />
      <div style={s.pane} />
      {!isLocked && (
        <div
          style={{ ...s.handle, ...handleScale(s.handle, zoom), touchAction: 'none' }}
          className={`touch-hit rounded-full transition-all ${isActive ? 'bg-blue-500 ring-2 ring-blue-300' : 'bg-blue-400 hover:bg-blue-500'}`}
          onPointerDown={onHandlePointerDown}
          onFocus={onSelect}
          title="Drag to reposition window"
          data-opening-id={win.id}
          data-ph="window-handle"
          role="button"
          tabIndex={0}
          aria-pressed={isActive}
          aria-label={handleLabel('Window', room, win, unitSystem)}
          data-draggable
        />
      )}
    </>
  );
}
