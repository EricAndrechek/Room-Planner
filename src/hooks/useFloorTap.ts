import { useEffect, useRef, type RefObject } from 'react';

/** How far (px) a press may move and still be a tap (as for a piece, and for tap-to-place). */
const TAP_SLOP_PX = 8;

/** What a press on the plan can be on, other than the floor: pieces, handles, rooms, controls. */
const CONTROL =
  'button, a, input, select, textarea, [role="button"], [role="dialog"], [role="menu"], [role="toolbar"], [data-draggable], [data-item-id]';

/**
 * On the empty floor (`room-floor`) or the background around the plan (`floor-background`). A
 * room's own area in Room Setup (`room-area`, which picks or moves a room) is neither.
 */
const onEmptyFloor = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element) || target.closest(CONTROL)) return false;
  const ph = target.closest('[data-ph]')?.getAttribute('data-ph');
  return ph === 'room-floor' || ph === 'floor-background';
};

/**
 * A tap on the empty floor or on the background around the plan: a text field that has focus is
 * left (which commits it, as leaving it always does), then `onTap` (the planner deselects, as
 * Escape does). Issue #69: in 35 of 36 replays people tapped the floor to deselect, and nothing
 * happened.
 *
 * A tap is one pointer pressed and released without moving more than TAP_SLOP_PX. A pan (a finger
 * dragged on the floor), a pinch (a second finger goes down) or a mouse drag is not, and nothing
 * happens before the release, so a pan never deselects on the way. Presses the plan's own controls
 * stop (tap-to-place, the selection bar, the warning popover) never get here.
 */
export function useFloorTap(containerRef: RefObject<HTMLElement | null>, onTap: () => void) {
  const latest = useRef(onTap);
  useEffect(() => {
    latest.current = onTap;
  });
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    /** Pointers down now, anywhere (more than one: a pinch, not a tap). */
    const pressed = new Set<number>();
    let down: { x: number; y: number; id: number } | null = null;

    const onAnyDown = (e: PointerEvent) => {
      // A gesture's first pointer: forget any whose release was never seen.
      if (e.isPrimary) pressed.clear();
      pressed.add(e.pointerId);
      if (pressed.size > 1) down = null;
    };
    const onAnyEnd = (e: PointerEvent) => {
      pressed.delete(e.pointerId);
      if (e.type === 'pointercancel' && down?.id === e.pointerId) down = null;
    };
    const onDown = (e: PointerEvent) => {
      if (pressed.size !== 1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
      down = onEmptyFloor(e.target) ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    };
    const onMove = (e: PointerEvent) => {
      if (down?.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) >= TAP_SLOP_PX) down = null;
    };
    const onUp = (e: PointerEvent) => {
      if (down?.id !== e.pointerId) return;
      const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < TAP_SLOP_PX;
      down = null;
      if (!tap) return;
      const field = document.activeElement;
      if (field instanceof HTMLElement && field.matches('input, textarea, select')) field.blur();
      latest.current();
    };

    window.addEventListener('pointerdown', onAnyDown, true);
    window.addEventListener('pointerup', onAnyEnd, true);
    window.addEventListener('pointercancel', onAnyEnd, true);
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointerdown', onAnyDown, true);
      window.removeEventListener('pointerup', onAnyEnd, true);
      window.removeEventListener('pointercancel', onAnyEnd, true);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [containerRef]);
}
