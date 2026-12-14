/**
 * Measurements on the canvas, drawn in floor coordinates and kept the same size on screen: every
 * wall's length on a dimension line outside it (inside the room on a wall another room shares),
 * and a selected door's or window's distances to both ends of its wall. Where the labels go is
 * core/geometry/measures.ts, the rule the export follows too.
 */
import { memo, useMemo } from 'react';
import { sharedStretches } from '../../core/floor';
import type { Point } from '../../core/geometry';
import { besideWall, openingMeasures, wallMeasures } from '../../core/geometry/measures';
import { labelSize } from '../../core/snapping';
import { feetToDisplay } from '../../core/units';
import { PIXELS_PER_UNIT } from '../../lib/constants';
import type { Id, Opening, Room, UnitSystem } from '../../types';
import { MeasureLine } from './SnapOverlay';

const P = PIXELS_PER_UNIT;
/** How far the walls are drawn outside the floor (canvas px, scaled with the plan). */
const WALL_OUT = 4;
/** How far a wall two rooms share reaches into each (canvas px). */
const SHARED_IN = 1.5;
/** Screen px: from the outside of the wall to the dimension line, which the label sits on. */
const LINE_GAP = 10;
/** Screen px: the extension lines at the corners run from this far off the wall to this far past the line. */
const EXT_FROM = 3;
const EXT_PAST = 5;
/** Screen px: the label's height, and the clearance kept around it along the wall. */
const LABEL_H = 16;
const LABEL_CLEAR = 4;
/** Screen px: a door's or window's distances are drawn this far into the room. */
const OPENING_INSET = 16;
/** Below this (feet, a quarter inch) an opening is flush with the corner: nothing to measure. */
const FLUSH = 1 / 48;

/** About 6.5 px a character at 11 px, plus the label's padding. */
const labelWidth = (text: string) => text.length * 6.5 + 8;

/**
 * Every wall's length, outside the walls: a thin line from corner to corner with the length on it,
 * turned along the wall (reading upwards on an upright wall), clear of doors swinging out (and of
 * every door and window while their handles show). A wall too short on screen for its label goes
 * without. Not drawn for `skipRoomId` (its corners are being edited, with their own lengths).
 * Depends on the rooms only, so dragging a piece does not redraw it.
 */
export const WallMeasures = memo(function WallMeasures({
  rooms,
  zoom,
  unitSystem,
  handles = false,
  skipRoomId = null,
}: {
  rooms: readonly Room[];
  zoom: number;
  unitSystem: UnitSystem;
  /** Door and window handles are on the walls (room setup). */
  handles?: boolean;
  skipRoomId?: Id | null;
}) {
  const k = 1 / zoom;
  const walls = useMemo(() => {
    const scale = P * zoom;
    const floor = { rooms: rooms as Room[] };
    return rooms.flatMap((room) => {
      if (room.id === skipRoomId) return [];
      return wallMeasures(room, {
        half: (length) => (labelWidth(feetToDisplay(length, unitSystem)) / 2 + LABEL_CLEAR) / scale,
        floor: rooms,
        allOpenings: handles,
        shared:
          rooms.length > 1
            ? (w) => sharedStretches(floor, room, w).map((s) => [s.from, s.to] as const)
            : undefined,
      })
        .filter((m) => m.fits)
        .map((m) => ({ room, m, text: feetToDisplay(m.length, unitSystem) }));
    });
  }, [rooms, zoom, unitSystem, handles, skipRoomId]);
  if (walls.length === 0) return null;
  // Canvas px from the floor, on the label's side of the wall.
  const at = (m: (typeof walls)[number]['m'], t: number, d: number) => {
    const p = besideWall(m, t, d / P);
    return { x: p.x * P, y: p.y * P };
  };
  const line = WALL_OUT + LINE_GAP * k;
  return (
    <>
      <svg
        className="absolute left-0 top-0 overflow-visible pointer-events-none"
        width={1}
        height={1}
        style={{ zIndex: 4 }}
        aria-hidden="true"
        data-testid="wall-measure-lines"
      >
        <g stroke="#94a3b8" strokeWidth={k}>
          {walls.map(({ room, m }) => {
            if (m.side !== 'outside') return null;
            const a = at(m, 0, line);
            const b = at(m, m.length, line);
            const ext = (t: number) => {
              const p = at(m, t, WALL_OUT + EXT_FROM * k);
              const q = at(m, t, line + EXT_PAST * k);
              return `M ${p.x} ${p.y} L ${q.x} ${q.y}`;
            };
            return (
              <path
                key={`${room.id}-${m.wall}`}
                d={`M ${a.x} ${a.y} L ${b.x} ${b.y} ${ext(0)} ${ext(m.length)}`}
                fill="none"
              />
            );
          })}
        </g>
      </svg>
      {walls.map(({ room, m, text }) => {
        const c = at(
          m,
          m.at,
          m.side === 'outside' ? line : SHARED_IN + (LABEL_CLEAR + LABEL_H / 2) * k,
        );
        return (
          <div
            key={`${room.id}-${m.wall}`}
            className="absolute whitespace-nowrap rounded-sm bg-white px-1 text-[11px] font-medium leading-4 tabular-nums text-slate-600 pointer-events-none"
            style={{
              left: c.x,
              top: c.y,
              transform: `translate(-50%, -50%) rotate(${m.angle}deg) scale(${k})`,
              zIndex: 4,
            }}
            data-testid="wall-measure"
            data-room={room.id}
            data-wall={m.wall}
            data-side={m.side}
            aria-hidden="true"
            translate="no"
          >
            {text}
          </div>
        );
      })}
    </>
  );
});

/**
 * A door's or window's place on its wall: lines from the corner its position is measured from to
 * its near edge, and from its far edge to the other corner, with their lengths, just inside the
 * room (the look of a selected piece's distances to the walls). A label with no room on its line
 * goes past the corner. A side flush with its corner has no line.
 */
export function OpeningMeasures({
  room,
  opening,
  zoom,
  unitSystem,
}: {
  room: Room;
  opening: Opening;
  zoom: number;
  unitSystem: UnitSystem;
}) {
  const scale = P * zoom;
  const { before, after } = openingMeasures(room, opening, OPENING_INSET / scale);
  return (
    <div
      className="absolute inset-0 pointer-events-none"
      style={{ zIndex: 60 }}
      aria-hidden="true"
      data-testid="opening-measures"
    >
      {(
        [
          ['before', before],
          ['after', after],
        ] as const
      ).map(([side, d]) => {
        if (d.length < FLUSH) return null;
        const text = feetToDisplay(d.length, unitSystem);
        const len = Math.hypot(d.edge.x - d.corner.x, d.edge.y - d.corner.y) || 1;
        // From the opening towards the corner.
        const dir = { x: (d.corner.x - d.edge.x) / len, y: (d.corner.y - d.edge.y) / len };
        const { w, h } = labelSize(text);
        const along = Math.abs(dir.x) * w + Math.abs(dir.y) * h;
        const labelAt: Point | undefined =
          d.length * scale >= along + 6
            ? undefined
            : {
                x: d.corner.x + (dir.x * (along / 2 + 6)) / scale,
                y: d.corner.y + (dir.y * (along / 2 + 6)) / scale,
              };
        return (
          <MeasureLine
            key={side}
            m={{ x1: d.corner.x, y1: d.corner.y, x2: d.edge.x, y2: d.edge.y, text, side }}
            zoom={zoom}
            active
            labelAt={labelAt}
            testId="opening-measure"
          />
        );
      })}
    </div>
  );
}
