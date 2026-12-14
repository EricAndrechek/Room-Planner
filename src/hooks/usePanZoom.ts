import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { MAX_ZOOM, MIN_ZOOM, PIXELS_PER_UNIT, ZOOM_STEP } from '../lib/constants';
import { clampZoom, computeFitZoom } from '../core/geometry';
import type { RoomDims } from '../types';

/**
 * Parts of the canvas covered by floating UI (px): the mode badge at the top; at the bottom, on
 * phones the bottom sheet with the zoom controls riding on it, on wide screens the room chips.
 * Fitting and revealing a piece use the area between them.
 */
/** A room's bounding box in feet. */
interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ViewInsets {
  top: number;
  bottom: number;
}
const NO_INSETS: ViewInsets = { top: 0, bottom: 0 };
/** Space kept between a revealed piece and the edges of the visible area (px). */
const REVEAL_MARGIN = 12;

/** Elements that start their own drag; a one-finger touch on them must not pan. */
const DRAGGABLE_SELECTOR = '[data-draggable], [role="button"], .cursor-grab, .cursor-crosshair';

/**
 * Canvas zoom & pan: trackpad pinch (ctrl+wheel) zooms, two-finger scroll
 * pans, touch pinch zooms + pans, one-finger touch on the background pans.
 * The room is fitted to the visible area shortly after mount, on window resize and when its size
 * changes. When the visible area changes (the phone sheet moved) a view that is still fitted is
 * fitted again; one the user zoomed or panned keeps the same spot in the middle.
 */
export function usePanZoom(
  containerRef: RefObject<HTMLElement | null>,
  room: RoomDims,
  isMobile: boolean,
  insets: ViewInsets = NO_INSETS,
) {
  const [zoom, setZoomState] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  // How far out zooming may go: MIN_ZOOM, or further if the last fit needed it (a very big room).
  const minZoomRef = useRef(MIN_ZOOM);
  // Whether the user zoomed or panned since the last fit.
  const movedRef = useRef(false);

  const setZoom = useCallback((value: number | ((z: number) => number)) => {
    const next = clampZoom(
      typeof value === 'function' ? value(zoomRef.current) : value,
      minZoomRef.current,
    );
    zoomRef.current = next;
    setZoomState(next);
  }, []);

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Room around the walls for their lengths (PlanMeasures), more than the phone's edge needs.
    const padding = isMobile ? 48 : 64;
    const fit = computeFitZoom(
      {
        width: rect.width - padding,
        height: Math.max(40, rect.height - insets.top - insets.bottom - padding),
      },
      room,
      PIXELS_PER_UNIT,
    );
    minZoomRef.current = Math.min(MIN_ZOOM, fit);
    movedRef.current = false;
    setZoom(fit);
    // The room is centered in the canvas; shift it to the middle of the visible part.
    setPan({ x: 0, y: (insets.top - insets.bottom) / 2 });
  }, [containerRef, isMobile, room, setZoom, insets.top, insets.bottom]);

  // Auto-fit once after layout settles (the sidebar animates for 300ms), so
  // shared links and small screens open with the whole room visible.
  const fitRef = useRef(fitToView);
  useEffect(() => {
    fitRef.current = fitToView;
  }, [fitToView]);
  useEffect(() => {
    const timer = setTimeout(() => fitRef.current(), 500);
    return () => clearTimeout(timer);
  }, []);

  // Re-fit when the room's size changes (typed, undone, another plan opened), so the whole room
  // stays in view: a room made much bigger or smaller would otherwise be off-screen or tiny.
  const lastRoom = useRef({ width: room.width, height: room.height });
  useEffect(() => {
    const last = lastRoom.current;
    if (last.width === room.width && last.height === room.height) return;
    lastRoom.current = { width: room.width, height: room.height };
    fitRef.current();
  }, [room.width, room.height]);

  // The visible area changed (the phone sheet moved): fit again, or keep the user's view centered.
  const lastInsets = useRef(insets);
  const followInsetsRef = useRef<(prev: ViewInsets, next: ViewInsets) => void>(() => {});
  useEffect(() => {
    followInsetsRef.current = (prev, next) => {
      if (!movedRef.current) {
        fitToView();
        return;
      }
      const shift = (next.top - next.bottom - (prev.top - prev.bottom)) / 2;
      setPan((p) => ({ x: p.x, y: p.y + shift }));
    };
  }, [fitToView]);
  useEffect(() => {
    const prev = lastInsets.current;
    if (prev.top === insets.top && prev.bottom === insets.bottom) return;
    lastInsets.current = { top: insets.top, bottom: insets.bottom };
    followInsetsRef.current(prev, lastInsets.current);
  }, [insets.top, insets.bottom]);

  // Re-fit on window resize (debounced).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fitRef.current(), 300);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(timer);
    };
  }, []);

  // Wheel + touch gestures (non-passive so they can preventDefault).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let lastDistance: number | null = null;
    let lastCenter: { x: number; y: number } | null = null;
    let pinching = false;
    let lastSingle: { x: number; y: number } | null = null;
    let singlePanning = false;

    const distance = (t: TouchList) =>
      Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const center = (t: TouchList) => ({
      x: (t[0]!.clientX + t[1]!.clientX) / 2,
      y: (t[0]!.clientY + t[1]!.clientY) / 2,
    });

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      movedRef.current = true;
      if (e.ctrlKey) {
        setZoom(zoomRef.current - e.deltaY * 0.01);
      } else {
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinching = true;
        singlePanning = false;
        lastDistance = distance(e.touches);
        lastCenter = center(e.touches);
        e.preventDefault();
      } else if (e.touches.length === 1) {
        const target = e.target instanceof Element ? e.target : null;
        if (!target?.closest(DRAGGABLE_SELECTOR)) {
          singlePanning = true;
          lastSingle = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinching) {
        e.preventDefault();
        movedRef.current = true;
        const d = distance(e.touches);
        if (lastDistance !== null) setZoom(zoomRef.current + (d - lastDistance) * 0.008);
        lastDistance = d;
        const c = center(e.touches);
        if (lastCenter !== null) {
          const prev = lastCenter;
          setPan((p) => ({ x: p.x + c.x - prev.x, y: p.y + c.y - prev.y }));
        }
        lastCenter = c;
      } else if (e.touches.length === 1 && singlePanning && lastSingle) {
        e.preventDefault();
        movedRef.current = true;
        const cur = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
        const prev = lastSingle;
        setPan((p) => ({ x: p.x + cur.x - prev.x, y: p.y + cur.y - prev.y }));
        lastSingle = cur;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinching = false;
        lastDistance = null;
        lastCenter = null;
      }
      if (e.touches.length === 0) {
        singlePanning = false;
        lastSingle = null;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [containerRef, setZoom]);

  const zoomIn = useCallback(() => {
    movedRef.current = true;
    setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP));
  }, [setZoom]);
  const zoomOut = useCallback(() => {
    movedRef.current = true;
    setZoom((z) => Math.max(minZoomRef.current, z - ZOOM_STEP));
  }, [setZoom]);

  /** Pan just enough that `el` (a piece) is inside the visible area (centered if it is bigger). */
  const reveal = useCallback(
    (el: Element) => {
      const c = containerRef.current?.getBoundingClientRect();
      if (!c) return;
      const r = el.getBoundingClientRect();
      const along = (lo: number, hi: number, start: number, end: number) => {
        if (end - start > hi - lo) return (lo + hi) / 2 - (start + end) / 2;
        if (start < lo) return lo - start;
        if (end > hi) return hi - end;
        return 0;
      };
      const m = REVEAL_MARGIN;
      const dx = along(c.left + m, c.right - m, r.left, r.right);
      const dy = along(c.top + insets.top + m, c.bottom - insets.bottom - m, r.top, r.bottom);
      if (dx || dy) setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    },
    [containerRef, insets.top, insets.bottom],
  );

  /**
   * The room's bounding box is about to change from `prev` to `next` (a corner dragged or nudged):
   * pan so the floor stays where it is on screen (the room is drawn centred on its box), and do
   * not re-fit for the new size.
   */
  const keepView = useCallback((prev: Bounds, next: Bounds) => {
    lastRoom.current = { width: next.right - next.left, height: next.bottom - next.top };
    const s = PIXELS_PER_UNIT * zoomRef.current;
    const dx = ((next.left + next.right - prev.left - prev.right) / 2) * s;
    const dy = ((next.top + next.bottom - prev.top - prev.bottom) / 2) * s;
    if (dx || dy) setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
  }, []);

  /**
   * Zoom to one part of the floor (`area`, feet, inside the floor's box `floor`): fit it to the
   * visible area and centre it there. The floor is drawn centred on its box, so the area's centre
   * is panned that far from the middle.
   */
  const zoomToArea = useCallback(
    (area: Bounds, floor: Bounds) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const padding = isMobile ? 48 : 96;
      const z = clampZoom(
        computeFitZoom(
          {
            width: rect.width - padding,
            height: Math.max(40, rect.height - insets.top - insets.bottom - padding),
          },
          { width: area.right - area.left, height: area.bottom - area.top },
          PIXELS_PER_UNIT,
        ),
        minZoomRef.current,
      );
      movedRef.current = true;
      setZoom(z);
      const s = PIXELS_PER_UNIT * z;
      const dx = ((area.left + area.right - floor.left - floor.right) / 2) * s;
      const dy = ((area.top + area.bottom - floor.top - floor.bottom) / 2) * s;
      setPan({ x: -dx, y: -dy + (insets.top - insets.bottom) / 2 });
    },
    [containerRef, isMobile, insets.top, insets.bottom, setZoom],
  );

  return { zoom, zoomRef, pan, zoomIn, zoomOut, fitToView, reveal, keepView, zoomToArea };
}
