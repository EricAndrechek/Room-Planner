import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useSelectOnFocus } from '../../hooks/useSelectOnFocus';
import { track } from '../../lib/analytics';
import { localeDecimal } from '../../lib/locale';
import { sizeEntryProps, type SizeReason } from '../../lib/diagnostics';
import {
  feetToDisplay,
  feetToInputValue,
  formatHint,
  lengthIn,
  normalizeLength,
  otherReadings,
  parseLength,
  showsUnit,
  shownLimits,
  roundNum,
  typedUnit,
  unitSuffix,
  unitSystemFor,
  type Reading,
} from '../../core/units';
import type { UnitSystem } from '../../types';
import { UnitsAdoptionContext } from './unitsAdoption';

interface DimensionInputProps {
  /** Current value in feet. */
  value: number;
  /** Called with the new value in feet: within [min, max], or adjusted as `clamp` / `allowAbove` say. */
  onChange: (feet: number) => void;
  className?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  label?: string;
  unitSystem?: UnitSystem;
  /** For a visible `<label htmlFor>`. */
  id?: string;
  /** The id of a hint under the field that says what it measures (`aria-describedby`). */
  describedBy?: string;
  /**
   * Room sides: a value above this many feet (but within `max`) is not used straight away. An
   * inline prompt asks first, offering a likely intended reading when there is one ("That's a
   * 117 ft room — did you mean 11'7"?").
   */
  confirmAbove?: number;
  /**
   * Out of range is clamped instead of rejected, with a note saying why: e.g. a door wider than
   * its wall becomes as wide as the wall ("Set to 12': the whole wall").
   */
  clamp?: { max: string; min?: string };
  /**
   * Above `max` is still allowed up to `upTo` feet, with `note` under the field (a piece bigger
   * than its room: it is drawn, and flagged as outside the room).
   */
  allowAbove?: { upTo: number; note: string };
  /**
   * Where to show the error and the "did you mean?" prompt instead of under the field: e.g. a
   * full-width row under a Width/Length pair, where a half-width column would cramp them.
   */
  messageSlot?: HTMLElement | null;
  /** Field name prefixed to those messages ("Width: …"), for when they are not under the field. */
  messageLabel?: string;
  /**
   * A stable name for the field (`room-width`, `item-depth`, `door-width`...), never the user's
   * own labels. Analytics say which field a size was typed in by it (and it is the element's
   * `data-ph`), and the planner finds the room's size field by it.
   */
  field: string;
  /**
   * The `id` of the next size box in the same group (room width -> length, piece width -> depth):
   * Return (the phone keyboard's Next) uses the size and goes on to it. Without it Return is Done.
   */
  next?: string;
}

/** How long the "84 in = 7'" echo stays in the box after a size typed in another unit (ms). */
const ECHO_MS = 4000;

/** What a commit did: used a size, changed nothing, asked "did you mean?", or showed an error. */
type Outcome = 'used' | 'unchanged' | 'asked' | 'error';

/** An entry waiting for "did you mean?": an unusually large room side, or out of range. */
interface Pending {
  /** The size as typed. */
  feet: number;
  /** Likely other readings, the likeliest first (its button is the main one). */
  alts: Reading[];
  why: 'large' | 'range';
  /** What keeping it as typed means (null: it can't be). */
  keep: { feet: number; note: string } | null;
  /** What was typed (analytics). */
  text: string;
  /** The question takes focus (Return, or focus left the field for nothing to type in). */
  focus: boolean;
  /** Return was pressed in a field with a next one: a choice made from the keyboard goes on to it. */
  next: boolean;
}

/** A reading as people say it: `132"` is "132 in". */
const said = (typed: string) => typed.replace(/^([\d.]+)"$/, '$1 in');

/** A large size as people say it: "117 ft" (imperial) or "45 m" (metric). */
const bigSize = (feet: number, unitSystem: UnitSystem) =>
  unitSystem === 'ft-in' || unitSystem === 'ft'
    ? `${roundNum(feet, 1)} ft`
    : feetToDisplay(feet, unitSystem);

/** What the user typed, quoted back in a message: trimmed and cut short. */
const quoted = (draft: string) => {
  const t = draft.trim();
  return t.length > 14 ? `${t.slice(0, 13)}…` : t;
};

/** Why a typed size was not used as typed (analytics `reason`). */
type Reason = SizeReason;

/**
 * Text input for lengths. Shows the value in the active unit system and accepts free-form input
 * with any unit (`12'6"`, `11 7`, `11'7`, `11 1/2'`, `150cm`, `2,5 m`...; see `parseLength`),
 * committing on blur or Return.
 * - Going into it selects the whole value, so typing replaces it (iOS included: see
 *   `useSelectOnFocus`). Return goes on to the `next` size box, or is Done.
 * - An empty field goes back to its value. Input that is not a length, or out of range, gets an
 *   inline error that says how to type it, unless the field clamps or allows it (`clamp`,
 *   `allowAbove`); a bare number with likely other readings (`60` for a 5' sofa: 60"; `132` for a
 *   room: 132" = 11') asks "did you mean?" first. While an error or a question shows, the box keeps
 *   what was typed; nothing is used until a choice is made, and Cancel (or Escape) puts the value
 *   back.
 * - A size typed in another unit than the plan shows is echoed in the box for a moment
 *   (`84"` -> `= 84 in` next to `7'`), or, while the plan's units have not been chosen, the plan
 *   takes that unit (`UnitsAdoptionContext`).
 */
export function DimensionInput({
  value,
  onChange,
  className = '',
  placeholder,
  min: minFeet = 0,
  max: maxFeet = 1000,
  label,
  unitSystem = 'ft-in',
  id,
  describedBy,
  confirmAbove,
  clamp,
  allowAbove,
  messageSlot,
  messageLabel,
  field,
  next,
}: DimensionInputProps) {
  // What the box shows instead of the value: what is being typed, or what was typed while its
  // error or question shows. Null: the value.
  const [draft, setDraft] = useState<string | null>(null);
  // Why the last entry was not used; cleared by the next edit.
  const [error, setError] = useState('');
  // What happened to the last entry when it was used, adjusted (clamped, or bigger than the room).
  const [note, setNote] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  // The last size typed in another unit: echoed in the box while the value is still that size.
  const [echo, setEcho] = useState<{ feet: number; units: UnitSystem; typed: string } | null>(null);
  // Typed in since the field got focus: leaving an untouched field uses nothing.
  const edited = useRef(false);
  const uid = useId();
  const errorId = `${uid}-error`;
  const noteId = `${uid}-note`;
  const promptId = `${uid}-confirm`;
  const inputRef = useRef<HTMLInputElement>(null);
  const selectAll = useSelectOnFocus();
  const adopt = useContext(UnitsAdoptionContext);
  const firstChoice = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending?.focus) firstChoice.current?.focus();
  }, [pending]);
  // The value changed under a focused box that nobody typed in (the plan just took the unit typed
  // in the box before, or Escape put the value back): it stays all selected, so typing replaces it.
  const valueShown = typeof value === 'number' ? feetToInputValue(value, unitSystem) : '';
  useEffect(() => {
    const el = inputRef.current;
    if (el && document.activeElement === el && !edited.current && draft === null) {
      el.setSelectionRange(0, el.value.length);
    }
  }, [valueShown, draft]);
  useEffect(() => {
    if (!echo) return;
    const timer = setTimeout(() => setEcho(null), ECHO_MS);
    return () => clearTimeout(timer);
  }, [echo]);
  // The value or the units changed from outside (undo, a drag, the units setting) while an entry
  // waits with its error or question: that entry was about the old value, so it goes.
  const [seen, setSeen] = useState({ value, unitSystem });
  if (seen.value !== value || seen.unitSystem !== unitSystem) {
    setSeen({ value, unitSystem });
    if (error || pending) {
      setDraft(null);
      setError('');
      setPending(null);
    }
  }
  // The limits as this unit system shows them (min up, max down): what the message says is what is enforced.
  const { min, max } = shownLimits({ min: minFeet, max: Math.max(minFeet, maxFeet) }, unitSystem);
  const hi = Math.max(min, max);
  const kind = confirmAbove !== undefined ? 'room' : 'piece';
  const show = (feet: number) => feetToDisplay(feet, unitSystem);
  // Analytics for an entry that was not used as typed: which field (its stable name, never the
  // label, which holds the user's own item name), the text typed, the size it was read as and the
  // limit it hit (lib/diagnostics.ts). Enough to tell a limit that is too tight from a typo.
  const entry = (text: string, reason?: Reason, feet?: number) =>
    sizeEntryProps({ field, text, unitSystem, reason, feet, min, max: hi });

  /**
   * A size used as typed, in a unit the plan does not show (`84"` in feet & inches): the plan
   * takes that unit if its units are not chosen yet, else the box echoes it (`= 84 in`).
   */
  const usedAsTyped = (text: string, feet: number) => {
    const unit = typedUnit(text, unitSystem, { decimal: localeDecimal() });
    if (!unit || showsUnit(unitSystem, unit)) return;
    const to = unitSystemFor(unit);
    if (to && adopt?.(to)) return;
    setEcho({ feet, units: unitSystem, typed: lengthIn(feet, unit) });
  };

  /** Put the value back: the entry and its error or question go. */
  const cancel = () => {
    edited.current = false;
    setDraft(null);
    setError('');
    setPending(null);
  };

  /** Go on from this field: to the next size box, or out (Done). */
  const goOn = () => {
    const to = next ? document.getElementById(next) : null;
    if (to) to.focus();
    else inputRef.current?.blur();
  };

  const choose = (
    choice: 'reinterpret' | 'keep' | 'cancel',
    alt: Reading | null,
    e?: MouseEvent<HTMLButtonElement> | null,
  ) => {
    if (!pending) return;
    cancel();
    if (choice === 'reinterpret' && alt) onChange(alt.feet);
    else if (choice === 'keep' && pending.keep) {
      onChange(pending.keep.feet);
      setNote(pending.keep.note);
      usedAsTyped(pending.text, pending.keep.feet);
    }
    const suggested = alt ?? pending.alts[0];
    track('dimension_confirm', {
      choice,
      why: pending.why,
      ...entry(pending.text, undefined, pending.feet),
      ...(suggested ? { suggested_ft: roundNum(suggested.feet, 4) } : {}),
    });
    // Keyboard users go back to the field (or on to the next one after Return); a tap does not pop
    // the phone keyboard up again.
    if (!e || e.detail === 0) {
      if (pending.next && choice !== 'cancel') goOn();
      else inputRef.current?.focus();
    }
  };

  const reject = (message: string, reason: Reason, text: string, feet?: number): Outcome => {
    setError(message);
    track('dimension_rejected', { ...entry(text, reason, feet), outcome: 'rejected' });
    return 'error';
  };
  /**
   * Used, but not as typed: clamped to the limit, or allowed past it; the note says so. `typed` is
   * the size as it was read, `feet` the one used.
   */
  const adjust = (
    feet: number,
    message: string,
    reason: Reason,
    outcome: string,
    text: string,
    typed: number,
  ): Outcome => {
    setDraft(null);
    onChange(feet);
    setNote(message);
    track('dimension_adjusted', { ...entry(text, reason, typed), outcome });
    return 'used';
  };

  /**
   * Use what was typed. `focus`: a question takes focus (Return, or focus left for nothing to type
   * in); `fromReturn`: Return in a field with a next one.
   */
  const commit = (focus: boolean, fromReturn: boolean): Outcome => {
    if (!edited.current) return 'unchanged';
    edited.current = false;
    const text = inputRef.current?.value ?? draft ?? '';
    setNote('');
    setEcho(null);
    const parse = { decimal: localeDecimal() };
    const parsed = parseLength(text, unitSystem, parse);
    if (!parsed.ok) {
      // Cleared and left: nothing to use, nothing wrong. The value comes back.
      if (parsed.problem === 'empty') {
        cancel();
        return 'unchanged';
      }
      if (parsed.problem === 'pair') {
        const first = normalizeLength(text, parse).split(/\s*(?:x|\*|by)\s*/)[0];
        return reject(
          `One size per field: type ${first} here and the other size in its own field`,
          'pair',
          text,
        );
      }
      return reject(
        `Couldn't read “${quoted(text)}”. Type it like ${formatHint(text, unitSystem)}`,
        'invalid',
        text,
      );
    }
    const feet = parsed.feet;
    const low = feet < min - 1e-9;
    const high = feet > hi + 1e-9;
    const ask = (p: Omit<Pending, 'text' | 'focus' | 'next'>): Outcome => {
      setError('');
      setPending({ ...p, text, focus, next: fromReturn });
      return 'asked';
    };
    if (low || high) {
      const reason: Reason = low ? 'min' : 'max';
      const canKeep =
        high && allowAbove && feet <= allowAbove.upTo + 1e-9
          ? { feet, note: allowAbove.note }
          : null;
      // A bare number that reads as something sensible another way (60 -> 60" for a sofa): ask.
      // (A room's other reading must be an ordinary size: below the "are you sure?" line.)
      const alts = otherReadings(text, unitSystem, { min, max: confirmAbove ?? hi }, kind, parse);
      if (alts.length) {
        track('dimension_rejected', {
          ...entry(text, reason, feet),
          outcome: 'suggested',
          suggested_ft: roundNum(alts[0]!.feet, 4),
        });
        return ask({ feet, alts, why: 'range', keep: canKeep });
      }
      if (canKeep) {
        const outcome = adjust(feet, canKeep.note, reason, 'allowed', text, feet);
        usedAsTyped(text, feet);
        return outcome;
      }
      if (clamp && (high || clamp.min)) {
        const to = high ? hi : min;
        return adjust(
          to,
          `Set to ${show(to)}: ${high ? clamp.max : clamp.min}`,
          reason,
          'clamped',
          text,
          feet,
        );
      }
      return reject(
        low
          ? `Min ${show(min)} (that's ${show(feet)})`
          : `Max ${show(hi)} (that's ${bigSize(feet, unitSystem)})`,
        reason,
        text,
        feet,
      );
    }
    setError('');
    if (confirmAbove !== undefined && feet > confirmAbove + 1e-9) {
      const alts = otherReadings(text, unitSystem, { min, max: confirmAbove }, 'room', parse);
      return ask({ feet, alts, why: 'large', keep: { feet, note: '' } });
    }
    setDraft(null);
    onChange(feet);
    usedAsTyped(text, feet);
    return 'used';
  };

  // The error / "did you mean?" prompt: under the field, or in `messageSlot` (a full-width row
  // under a pair of fields), named after the field so it is clear which one it is about.
  const prefix = messageLabel ? <span className="font-semibold">{messageLabel}: </span> : null;
  // The question: "That's a 132 ft room — did you mean 132 in or 13'2"?" for a room side, or
  // "That's 60 ft — did you mean 60 in?" for a bare number out of range.
  const question = (p: Pending) => {
    const what =
      p.why === 'large' ? `a ${bigSize(p.feet, unitSystem)} room` : bigSize(p.feet, unitSystem);
    if (!p.alts.length) return `That's ${what} — keep it?`;
    return `That's ${what} — did you mean ${p.alts.map((a) => said(a.typed)).join(' or ')}?`;
  };
  // A reading's button: what it was read as and what that is here ("132 in = 11'"), or just the
  // size when that is how it was read ("13'2"").
  const reading = (a: Reading) => {
    const shown = show(a.feet);
    return said(a.typed) === shown ? shown : `${said(a.typed)} = ${shown}`;
  };
  const choiceClass = (main: boolean) =>
    `px-2 py-1 rounded-sm text-[11px] font-medium transition-colors ${
      main
        ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
        : 'bg-white border border-amber-300 hover:bg-amber-100 text-amber-950'
    }`;
  const messages =
    error || pending || note ? (
      <>
        {error && (
          <div className="mt-1 flex items-start gap-2">
            <p id={errorId} className="flex-1 text-[10px] leading-tight text-red-700" role="alert">
              {prefix}
              {error}
            </p>
            <button
              type="button"
              onClick={() => cancel()}
              className="shrink-0 -mt-1 min-h-6 px-1.5 rounded-sm text-[10px] font-medium text-slate-600 underline hover:bg-slate-100"
              data-testid="dimension-cancel"
            >
              Cancel
            </button>
          </div>
        )}
        {note && !error && !pending && (
          <p
            id={noteId}
            className="mt-1 text-[10px] leading-tight text-amber-800"
            role="status"
            data-testid="dimension-note"
          >
            {prefix}
            {note}
          </p>
        )}
        {pending && (
          // Focus moves to the first choice, so the group's question is read out with it.
          <div
            role="group"
            aria-labelledby={`${promptId}-text`}
            className="mt-1 p-2 rounded-md border border-amber-300 bg-amber-50 text-amber-950"
            data-testid="dimension-confirm"
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              e.stopPropagation();
              choose('cancel', null);
            }}
          >
            <p id={`${promptId}-text`} className="text-[11px] leading-snug mb-1.5">
              {prefix}
              {question(pending)}
            </p>
            <div className="flex flex-wrap gap-1.5 [&>button]:whitespace-nowrap">
              {pending.alts.map((a, i) => (
                <button
                  key={a.typed}
                  ref={i === 0 ? firstChoice : undefined}
                  type="button"
                  onClick={(e) => choose('reinterpret', a, e)}
                  className={choiceClass(i === 0)}
                >
                  {reading(a)}
                </button>
              ))}
              {pending.keep && (
                <button
                  ref={pending.alts.length ? undefined : firstChoice}
                  type="button"
                  onClick={(e) => choose('keep', null, e)}
                  className={choiceClass(!pending.alts.length)}
                >
                  {pending.alts.length ? `Keep ${bigSize(pending.feet, unitSystem)}` : 'Keep'}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => choose('cancel', null, e)}
                className={choiceClass(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </>
    ) : null;

  const suffix = unitSuffix(unitSystem);
  const shown = draft ?? valueShown;
  // The echo stays only while the box still shows that size in those units.
  const echoed =
    echo && draft === null && echo.units === unitSystem && Math.abs(echo.feet - value) < 1e-6
      ? echo
      : null;

  return (
    <div className="relative w-full">
      {/* The value and its unit are measurements: a page translator must not reword them. */}
      <div className="relative flex items-center" translate="no">
        <input
          ref={inputRef}
          id={id}
          data-ph={field}
          type="text"
          inputMode="text"
          enterKeyHint={next ? 'next' : 'done'}
          value={shown}
          onChange={(e) => {
            edited.current = true;
            setDraft(e.target.value);
            setError('');
            setNote('');
            setPending(null);
            setEcho(null);
          }}
          onMouseDown={selectAll.onMouseDown}
          onMouseUp={selectAll.onMouseUp}
          onClick={selectAll.onClick}
          onFocus={(e) => {
            edited.current = false;
            setEcho(null);
            selectAll.onFocus(e);
          }}
          onBlur={(e: FocusEvent<HTMLInputElement>) => {
            // Focus left for another field to type in (a tap on Length): a question waits in its
            // row instead of taking focus (and the keyboard) away from there.
            const to = e.relatedTarget as HTMLElement | null;
            const typing =
              !!to && (/^(INPUT|TEXTAREA|SELECT)$/.test(to.tagName) || to.isContentEditable);
            commit(!typing, false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && (draft !== null || error || pending)) {
              // Escape puts the value back (and is not also a shortcut elsewhere).
              e.preventDefault();
              e.stopPropagation();
              cancel();
              return;
            }
            if (e.key !== 'Enter') return;
            // The commit may move focus to the "did you mean?" buttons: this Return must not
            // press one of them too.
            e.preventDefault();
            const outcome = commit(true, !!next);
            if (outcome === 'asked' || outcome === 'error') return;
            // Return again on an entry that is still waiting: its question, or its error.
            if (pending) return firstChoice.current?.focus();
            if (error) return;
            goOn();
          }}
          className={`${className} ${error ? 'border-red-400 focus:ring-red-500' : ''} ${suffix ? 'pr-7' : ''} flex-1`}
          placeholder={placeholder}
          aria-label={label || placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [error ? errorId : pending ? `${promptId}-text` : note ? noteId : '', describedBy ?? '']
              .filter(Boolean)
              .join(' ') || undefined
          }
        />
        {echoed ? (
          <span
            className="absolute right-1.5 text-[10px] text-indigo-700 pointer-events-none select-none bg-white px-0.5"
            aria-hidden="true"
            data-testid="dimension-echo"
          >
            {suffix ? `${suffix} ` : ''}= {echoed.typed}
          </span>
        ) : (
          suffix && (
            <span className="absolute right-1.5 text-[10px] text-slate-500 pointer-events-none select-none bg-white px-0.5">
              {suffix}
            </span>
          )
        )}
      </div>
      {/* Says the echo ("84 in = 7'"): a polite live region, mounted before it has anything to say. */}
      <span className="sr-only" role="status" translate="no">
        {echoed ? `${echoed.typed} = ${show(echoed.feet)}` : ''}
      </span>
      {messages && (messageSlot ? createPortal(messages, messageSlot) : messages)}
    </div>
  );
}
