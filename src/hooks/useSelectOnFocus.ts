import { useRef, type FocusEvent, type MouseEvent } from 'react';

type Field = HTMLInputElement;

/**
 * Handlers for a name field that starts with a default name ("New Item", "Room 2", "Untitled"):
 * going into it selects the whole name, so typing replaces it; a click while it already has focus
 * places the caret as usual. (The piece name was the most clicked control and the most rage-clicked
 * one, 2026-11-28 to 12-11: replacing a default name meant deleting it by hand.)
 *
 * The selection is made after the focus event: the click or tap that focused the field places its
 * caret after the focus handlers have run (Safari, iOS Safari), which would undo a select() made in
 * them. So it is made a frame later, and again on that click, whose mouseup must not clear it
 * either (Safari collapses the selection on the mouseup of the click that focused the field).
 * A name already changed by then (typed, pasted, filled) is left as it is.
 */
export function useSelectOnFocus() {
  /** The press now going on focused the field (it was not focused before it). */
  const focusing = useRef(false);
  /** The name when the field got focus. */
  const atFocus = useRef('');
  const selectAll = (el: Field) => {
    if (document.activeElement !== el || el.readOnly || el.value !== atFocus.current) return;
    el.setSelectionRange(0, el.value.length);
  };
  return {
    onMouseDown: (e: MouseEvent<Field>) => {
      focusing.current = document.activeElement !== e.currentTarget;
    },
    onFocus: (e: FocusEvent<Field>) => {
      const el = e.currentTarget;
      atFocus.current = el.value;
      requestAnimationFrame(() => selectAll(el));
    },
    onMouseUp: (e: MouseEvent<Field>) => {
      if (focusing.current) e.preventDefault();
    },
    onClick: (e: MouseEvent<Field>) => {
      if (!focusing.current) return;
      focusing.current = false;
      selectAll(e.currentTarget);
    },
  };
}
