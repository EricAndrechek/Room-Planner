import type { Plan, Unit } from './schema';
import type { UnitSystem } from './types';

// Conversion factors (to feet). Internal storage is always feet.
export const FEET_PER_METER = 3.28084;
export const FEET_PER_CM = 0.0328084;
export const FEET_PER_INCH = 1 / 12;
export const FEET_PER_MM = FEET_PER_CM / 10;

export const roundNum = (num: number, decimals = 2): number => {
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor) / factor;
};

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** A unit a length can be typed in. */
export type LengthUnit = 'ft' | 'in' | 'm' | 'cm' | 'mm';

const FEET_PER: Record<LengthUnit, number> = {
  ft: 1,
  in: FEET_PER_INCH,
  m: FEET_PER_METER,
  cm: FEET_PER_CM,
  mm: FEET_PER_MM,
};

const UNIT_ALIASES: Record<string, LengthUnit> = {
  "'": 'ft',
  ft: 'ft',
  foot: 'ft',
  feet: 'ft',
  "''": 'in',
  '"': 'in',
  in: 'in',
  inch: 'in',
  inches: 'in',
  m: 'm',
  meter: 'm',
  meters: 'm',
  metre: 'm',
  metres: 'm',
  cm: 'cm',
  centimeter: 'cm',
  centimeters: 'cm',
  centimetre: 'cm',
  centimetres: 'cm',
  mm: 'mm',
  millimeter: 'mm',
  millimeters: 'mm',
  millimetre: 'mm',
  millimetres: 'mm',
};

/** Unit-less number interpreted in the active unit system. */
const SYSTEM_FEET_PER: Record<UnitSystem, number> = {
  'ft-in': 1,
  ft: 1,
  in: FEET_PER_INCH,
  m: FEET_PER_METER,
  cm: FEET_PER_CM,
};

/** Why a typed length could not be read: nothing typed, two sizes in one field, or not a length. */
export type LengthProblem = 'empty' | 'pair' | 'invalid';

export type LengthParse = { ok: true; feet: number } | { ok: false; problem: LengthProblem };

const VULGAR_FRACTIONS: Record<string, string> = {
  '½': ' 1/2',
  '¼': ' 1/4',
  '¾': ' 3/4',
  '⅛': ' 1/8',
  '⅜': ' 3/8',
  '⅝': ' 5/8',
  '⅞': ' 7/8',
  '⅓': ' 1/3',
  '⅔': ' 2/3',
};

/** How a typed length is read where the text alone is ambiguous: the user's decimal separator. */
export interface ParseOptions {
  /** What `d,ddd` means: `','` a decimal comma (`9,999` = 9.999), `'.'` (default) thousands (9999). */
  decimal?: ',' | '.';
}

const otherSeparator = (d: ',' | '.'): ',' | '.' => (d === ',' ? '.' : ',');

/**
 * One number with commas and/or periods in it, as plain digits and at most one decimal point.
 * - both kinds: the last one is the decimal point (`1.234,5` and `1,234.5` are 1234.5);
 * - repeated three-digit groups are thousands (`1,234,567`, `1.234.567`);
 * - a lone leading 0 before a comma is a decimal (`0,125`);
 * - otherwise one comma is a decimal point, except `d,ddd` (one to three digits, then exactly
 *   three), which follows `decimal` (`9,999` is 9999 or 9.999).
 * A period alone stays a decimal point.
 */
const resolveSeparators = (tok: string, decimal: ',' | '.'): string => {
  if (!tok.includes(',')) {
    // Periods only: one is a decimal point; repeated three-digit groups are thousands.
    return /^\d{1,3}(?:\.\d{3}){2,}$/.test(tok) ? tok.replace(/\./g, '') : tok;
  }
  const groups = tok.split(/[.,]/);
  const seps = tok.match(/[.,]/g) ?? [];
  if (new Set(seps).size > 1) {
    // Both: the last separator is the decimal point, the rest are thousands.
    const last = seps[seps.length - 1];
    const at = tok.lastIndexOf(last);
    return tok.slice(0, at).replace(/[.,]/g, '') + '.' + tok.slice(at + 1);
  }
  if (seps.length > 1) {
    // Commas only, more than one: thousands when grouped like it, else not a number we can read.
    return /^\d{1,3}(?:,\d{3})+$/.test(tok) ? tok.replace(/,/g, '') : tok.replace(/,/g, '.');
  }
  const [before, after] = groups;
  if (before === '0' || after.length !== 3 || before.length > 3 || decimal === ',') {
    return `${before}.${after}`;
  }
  return before + after;
};

/**
 * What people type, in one spelling: lower case; full-width and other compatibility forms folded
 * (NFKC); prime, curly and backtick marks as `'` and `"` (two `'` are `"`); dashes as `-`; `½` and
 * friends as ` 1/2`; a comma between digits as a decimal point (`2,5 m`, `0,125`), or a thousands
 * separator (`1,200 mm`); with both a comma and a period the last is the decimal point (`1.234,5`
 * and `1,234.5` are 1234.5). When it could be either (`9,999`: one to three digits, a comma,
 * exactly three) `options.decimal` says which the user's locale uses (default `'.'`: thousands);
 * a letter `l` typed for the digit 1 (`l2'`, `1l`) as 1.
 */
export const normalizeLength = (input: string, options: ParseOptions = {}): string =>
  input
    .replace(/[½¼¾⅛⅜⅝⅞⅓⅔]/g, (c) => VULGAR_FRACTIONS[c] ?? c)
    .normalize('NFKC')
    .toLowerCase()
    // `l` for 1: before a digit and not part of a word, or between digits ("mil" stays a word).
    .replace(/(?<![a-z])l(?=[\d.])|(?<=\d)l(?=[\d'"\s]|$)/g, '1')
    .replace(/[′’‘`´ʹʼ]/g, "'")
    .replace(/[″“”„〃ʺ]/g, '"')
    .replace(/''/g, '"')
    .replace(/⁄/g, '/')
    .replace(/[−–—‐]/g, '-')
    .replace(/×/g, 'x')
    .replace(/\d+(?:[.,]\d+)+/g, (tok) => resolveSeparators(tok, options.decimal ?? '.'))
    .trim();

// A number: `12`, `12.5`, `.5`, `12.` or a fraction (`1/2`), or a whole number and a fraction
// (`11 1/2`, `11-1/2`).
const NUMBER_RE = /(\d+(?:\.\d*)?|\.\d+)(?:(?:\s+|-)(\d+)\/(\d+)|\/(\d+))?/y;
// Its unit, if any. Word units must not be followed by another letter ("12 minutes" is not 12 m);
// a full stop after one is fine ("12 ft.").
const UNIT_RE =
  /\s*('|"|(?:feet|foot|ft|inches|inch|in|millimet(?:er|re)s?|mm|centimet(?:er|re)s?|cm|met(?:er|re)s?|m)(?![a-z])\.?)/y;
// Between two values: spaces, a comma, a plus, or a dash (`11-7`, `11'-7"`).
const GAP_RE = /\s*[,;+-]?\s*/y;
// Two sizes typed in one field: `12x10`, `12' x 10'`, `3 m by 4 m`, `12*10`.
const PAIR_RE = /\d\s*(?:'|"|[a-z]+\.?)?\s*(?:x|\*|by)\s*\.?\d/;

/**
 * Read a typed length (in feet). Every form the old parser read still works (`12'6"`, `150in`,
 * `3.5m`, `1m 20cm`, `11 7`, bare numbers in the active unit), plus the ones people actually type:
 * `11'7`, `11' 7"`, `11'7''`, `11ft7`, `11 ft 7 in`, `11-7`, `11.5'`, `11 1/2'`, `7"` or `7in`
 * alone, Unicode primes and curly quotes, `2,5 m`, and `cm` / `m` / `mm` in any unit system;
 * inches of 12 or more carry into feet (`5'18"` = 6'6"); stray marks at the end are dropped
 * (`9'9""`, `99":`); and a letter `l` typed for 1 is read as 1 (`l2'`).
 *
 * A bare number is in the active unit system; one after a feet value is inches (`12'6`), and after
 * a meter value centimeters (`1m 20`). In feet & inches and decimal feet, a second bare number is
 * inches (`11 7` = 11'7"), as it is after a second `'` (`11'7'`). Anything else (letters that are
 * not a unit, three numbers with no units, a size pair) is not a length.
 */
export function parseLength(
  input: string,
  unitSystem: UnitSystem = 'ft-in',
  options: ParseOptions = {},
): LengthParse {
  const r = readLength(input, unitSystem, options);
  return r.ok ? { ok: true, feet: r.feet } : r;
}

/** A typed length read into its values, each with the unit it was read in. */
type LengthRead =
  | { ok: true; feet: number; units: LengthUnit[]; explicit: boolean }
  | { ok: false; problem: LengthProblem };

/** `parseLength`, also saying which unit each value was read in and whether the first had a unit. */
function readLength(input: string, unitSystem: UnitSystem, options: ParseOptions): LengthRead {
  // Stray marks after the last value's own mark add nothing: `9'9""`, `9'9"'`, `99":`, `9' .`.
  const str = normalizeLength(input, options)
    .replace(/(\d\.?\s*['"])[\s'".:;,]+$/, '$1')
    .replace(/(\d)\s*[\s.:;,]*[:;,][\s.:;,]*$|(\d)\s+\.$/, '$1$2');
  if (!str) return { ok: false, problem: 'empty' };
  if (!/\d/.test(str)) return { ok: false, problem: 'invalid' };
  if (PAIR_RE.test(str)) return { ok: false, problem: 'pair' };
  let pos = 0;
  let negative = false;
  if (str[0] === '-' || str[0] === '+') {
    negative = str[0] === '-';
    pos = 1;
  }
  const tokens: { value: number; unit: LengthUnit | null; mark: string | null }[] = [];
  while (pos < str.length) {
    if (tokens.length) {
      GAP_RE.lastIndex = pos;
      pos += GAP_RE.exec(str)![0].length;
    } else {
      while (str[pos] === ' ') pos++;
    }
    if (pos >= str.length) break;
    NUMBER_RE.lastIndex = pos;
    const n = NUMBER_RE.exec(str);
    if (!n) return { ok: false, problem: 'invalid' };
    pos += n[0].length;
    let value = parseFloat(n[1]!);
    if (n[2] !== undefined) value += Number(n[2]) / Number(n[3]);
    if (n[4] !== undefined) value /= Number(n[4]);
    if (!Number.isFinite(value)) return { ok: false, problem: 'invalid' };
    UNIT_RE.lastIndex = pos;
    const u = UNIT_RE.exec(str);
    let mark: string | null = null;
    if (u) {
      pos += u[0].length;
      mark = u[1]!.replace(/\.$/, '');
    }
    tokens.push({ value, unit: mark ? (UNIT_ALIASES[mark] ?? null) : null, mark });
    if (tokens.length > 3) return { ok: false, problem: 'invalid' };
  }
  if (!tokens.length) return { ok: false, problem: 'invalid' };

  const feetLike = unitSystem === 'ft-in' || unitSystem === 'ft';
  /** The unit a bare number is read in, as a length unit (feet & inches: feet). */
  const systemUnit: LengthUnit = feetLike ? 'ft' : unitSystem;
  let total = 0;
  const units: LengthUnit[] = [];
  // The unit of the value before (a bare first number counts as the active unit's).
  let prev: LengthUnit | null = null;
  for (const t of tokens) {
    let unit = t.unit;
    if (prev === null) {
      unit ??= systemUnit;
    } else if (unit === null) {
      // The bare number after a value is the next unit down: inches after feet, cm after meters.
      if (prev === 'ft') unit = 'in';
      else if (prev === 'm') unit = 'cm';
      else return { ok: false, problem: 'invalid' }; // "7in 5", "20cm 3": nothing smaller
    } else if (prev === 'ft' && unit === 'ft' && t.mark === "'") {
      unit = 'in'; // 11'7' : the second mark meant inches
    } else if (FEET_PER[unit] >= FEET_PER[prev]) {
      return { ok: false, problem: 'invalid' }; // "6in 2ft", "20cm 1m": larger after smaller
    }
    total += t.value * FEET_PER[unit];
    units.push(unit);
    prev = unit;
  }
  return {
    ok: true,
    feet: negative ? -total : total,
    units,
    explicit: tokens[0]!.unit !== null,
  };
}

/**
 * The unit a length was typed in, when the text says so: the first value's own unit (`84"` and
 * `84 inches` are inches, `7'6"` and `7 ft` feet, `1m 20` meters). Null for a bare number (read in
 * the active unit system) and for anything that is not a length.
 */
export function typedUnit(
  input: string,
  unitSystem: UnitSystem = 'ft-in',
  options: ParseOptions = {},
): LengthUnit | null {
  const r = readLength(input, unitSystem, options);
  return r.ok && r.explicit ? r.units[0]! : null;
}

/** The unit system that shows lengths in `unit` (feet: feet & inches). Null for millimeters. */
export const unitSystemFor = (unit: LengthUnit): UnitSystem | null =>
  unit === 'ft' ? 'ft-in' : unit === 'mm' ? null : unit;

/** Whether `unitSystem` shows lengths in `unit` (feet & inches and decimal feet are both feet). */
export const showsUnit = (unitSystem: UnitSystem, unit: LengthUnit): boolean =>
  unit === 'ft' ? unitSystem === 'ft-in' || unitSystem === 'ft' : unitSystem === unit;

/** A length as it is said in `unit`: `7'6"`, `90 in`, `2.29 m`, `228.6 cm`, `2286 mm`. */
export const lengthIn = (feet: number, unit: LengthUnit): string =>
  unit === 'mm'
    ? `${roundNum(feet / FEET_PER_MM, 0)} mm`
    : feetToDisplay(feet, unit === 'ft' ? 'ft-in' : unit);

/**
 * Parse a user-entered length into feet (see `parseLength`); 0 for anything that is not a length.
 */
export const parseToFeet = (
  input: string | number | null | undefined,
  unitSystem: UnitSystem = 'ft-in',
  options: ParseOptions = {},
): number => {
  if (input === null || input === undefined || input === '') return 0;
  if (typeof input === 'number')
    return Number.isFinite(input) ? input * SYSTEM_FEET_PER[unitSystem] : 0;
  const r = parseLength(input, unitSystem, options);
  return r.ok ? r.feet : 0;
};

/**
 * What a typed size looks like, with nothing of what it says: every digit becomes 9, letters and
 * marks stay, at most 12 characters (`11'7"` -> `99'9"`, `2,5 m` -> `9,9 m`). For analytics: which
 * forms people type that are not read (events also carry the text itself: lib/diagnostics.ts).
 */
export const inputShape = (input: string): string =>
  input
    .trim()
    .replace(/\p{Nd}/gu, '9')
    .slice(0, 12);

/** Format the ft-in display (`12'6"`), handling negatives and inch rounding to 12. */
const formatFeetInches = (feet: number): string => {
  if (feet < 0) {
    const abs = formatFeetInches(-feet);
    return abs === "0'" ? abs : `-${abs}`;
  }
  const wholeFeet = Math.floor(feet);
  const inches = Math.round((feet - wholeFeet) * 12);
  if (inches === 12) return `${wholeFeet + 1}'`;
  if (inches === 0) return `${wholeFeet}'`;
  if (wholeFeet === 0) return `${inches}"`;
  return `${wholeFeet}'${inches}"`;
};

/** Human display with unit suffix, e.g. `12'6"`, `12.5 ft`, `3.81 m`. */
export const feetToDisplay = (feet: number, unitSystem: UnitSystem = 'ft-in'): string => {
  if (!Number.isFinite(feet)) return '0';
  switch (unitSystem) {
    case 'ft-in':
      return formatFeetInches(feet);
    case 'ft':
      return `${roundNum(feet, 2)} ft`;
    case 'in':
      return `${roundNum(feet * 12, 1)} in`;
    case 'm':
      return `${roundNum(feet / FEET_PER_METER, 2)} m`;
    case 'cm':
      return `${roundNum(feet / FEET_PER_CM, 1)} cm`;
  }
};

/** Value shown inside a dimension input (the suffix is drawn separately except for ft-in). */
export const feetToInputValue = (feet: number, unitSystem: UnitSystem = 'ft-in'): string => {
  if (!Number.isFinite(feet)) return '0';
  switch (unitSystem) {
    case 'ft-in':
      return formatFeetInches(feet);
    case 'ft':
      return roundNum(feet, 2).toString();
    case 'in':
      return roundNum(feet * 12, 1).toString();
    case 'm':
      return roundNum(feet / FEET_PER_METER, 2).toString();
    case 'cm':
      return roundNum(feet / FEET_PER_CM, 1).toString();
  }
};

/** Unit suffix drawn inside dimension inputs (ft-in values carry their own marks). */
export const unitSuffix = (unitSystem: UnitSystem): string | null =>
  unitSystem === 'ft-in' ? null : unitSystem;

/** Feet -> raw number in the target unit system (share/export format; keeps precision). */
export const feetToUnitValue = (feet: number, unitSystem: UnitSystem = 'ft-in'): number => {
  if (!feet && feet !== 0) return 0;
  switch (unitSystem) {
    case 'ft-in': // stored as decimal feet to preserve precision
    case 'ft':
      return roundNum(feet, 6);
    case 'in':
      return roundNum(feet * 12, 4);
    case 'm':
      return roundNum(feet / FEET_PER_METER, 6);
    case 'cm':
      return roundNum(feet / FEET_PER_CM, 4);
    default:
      return roundNum(feet, 6);
  }
};

/** Raw number in the source unit system -> feet (share/import format). */
export const unitValueToFeet = (value: number, unitSystem: string = 'ft-in'): number => {
  if (!value && value !== 0) return 0;
  switch (unitSystem) {
    case 'ft-in':
    case 'ft':
      return value;
    case 'in':
      return value / 12;
    case 'm':
      return value * FEET_PER_METER;
    case 'cm':
      return value * FEET_PER_CM;
    default:
      return value;
  }
};

/** Room area. Always square feet (the app's historical display). */
export const formatArea = (width: number, height: number): string =>
  `${roundNum(width * height, 1)} sq ft`;

// --- Keyboard nudge steps -----------------------------------------------------------------

/** How far one arrow-key press moves: `fine` (Alt/Option or Ctrl/Cmd), `normal`, `coarse` (Shift). */
export type NudgeSize = 'fine' | 'normal' | 'coarse';

const isMetric = (u: UnitSystem) => u === 'm' || u === 'cm';

/**
 * Arrow-key step in feet, in round numbers of the user's units: imperial 1 in / 3 in / 1 ft,
 * metric 1 cm / 5 cm / 25 cm. The single place these steps are defined (the keyboard handler,
 * help text and tests all read it).
 */
export const nudgeStep = (size: NudgeSize, unitSystem: UnitSystem): number => {
  if (isMetric(unitSystem)) {
    return { fine: 1, normal: 5, coarse: 25 }[size] * FEET_PER_CM;
  }
  return { fine: FEET_PER_INCH, normal: 0.25, coarse: 1 }[size];
};

// --- Room size limits and the "did you mean?" check -----------------------------------------

/**
 * Hard ceiling for a room side: 500 ft, or 150 m when working in metric (about 492 ft). Only a
 * safety net against nonsense; ordinary large rooms are confirmed instead (see below).
 */
export const roomMaxFeet = (unitSystem: UnitSystem): number =>
  isMetric(unitSystem) ? 150 * FEET_PER_METER : 500;

/** Above this a room side is unusual enough to ask before using it: 50 ft, or 15 m in metric. */
export const roomConfirmAboveFeet = (unitSystem: UnitSystem): number =>
  isMetric(unitSystem) ? 15 * FEET_PER_METER : 50;

/** Where a typed size goes: a room side, or anything else (a piece, a door, a position). */
export type SizeKind = 'room' | 'piece';

/** Another reading of a typed number: its length, and how to type it to mean that. */
export interface Reading {
  feet: number;
  /** The input that reads that way, e.g. `60"`, `450 cm`, `0.8 m`. */
  typed: string;
}

/**
 * Plausible other readings of a size that is out of range or unusually large, the likeliest first;
 * none when there is none. Only a unit-less number is reinterpreted, as the usual slip for each
 * unit system:
 * - feet & inches and decimal feet, for a room: inches first (`132` = 132" = 11', people measure
 *   with a tape in inches), then for a bare 3-4 digit number feet then inches (`117` = 11'7",
 *   `1210` = 12'10"; the inches must be 0-11);
 * - for anything else (`kind: 'piece'`) one reading: inches (`60` = 60" = 5'), or in feet & inches
 *   failing that, feet then inches;
 * - meters: a bare number is centimeters (`450` = 4.5 m); centimeters: millimeters (too large)
 *   or meters (too small: `0,8` = 0.8 m).
 * Each reading must itself be a sensible size: within [`min`, `max`] feet.
 */
export function otherReadings(
  input: string,
  unitSystem: UnitSystem,
  { min, max }: { min: number; max: number },
  kind: SizeKind = 'room',
  options: ParseOptions = {},
): Reading[] {
  // A comma that could be a decimal point or a thousands separator: if the other reading fits, offer it.
  const decimal = options.decimal ?? '.';
  const here = normalizeLength(input, { decimal });
  const there = normalizeLength(input, { decimal: otherSeparator(decimal) });
  if (here !== there) {
    const r = parseLength(input, unitSystem, { decimal: otherSeparator(decimal) });
    if (r.ok && r.feet >= min - 1e-9 && r.feet <= max + 1e-9)
      return [{ feet: r.feet, typed: there }];
  }
  const s = here;
  if (!/^\d*\.?\d+$/.test(s)) return [];
  const n = Number(s);
  const ok = (feet: number, typed: string): Reading | null =>
    feet >= min - 1e-9 && feet <= max + 1e-9 ? { feet, typed } : null;
  const asInches = () => ok(n / 12, `${s}"`);
  const asFeetInches = (): Reading | null => {
    if (!/^\d{3,4}$/.test(s)) return null;
    const twoDigitInches = s.length === 4 ? Number(s.slice(2)) : NaN;
    const feet =
      twoDigitInches <= 11
        ? Number(s.slice(0, 2)) + twoDigitInches / 12
        : s.length === 3
          ? Number(s.slice(0, 2)) + Number(s.slice(2)) / 12
          : null;
    return feet === null ? null : ok(feet, feetToDisplay(feet, 'ft-in'));
  };
  const some = (...readings: (Reading | null)[]) =>
    readings.filter((r): r is Reading => r !== null);
  if (unitSystem === 'ft-in' || unitSystem === 'ft') {
    if (kind === 'room') return some(asInches(), asFeetInches());
    return some(unitSystem === 'ft-in' ? (asInches() ?? asFeetInches()) : asInches());
  }
  if (unitSystem === 'm') return some(ok(n * FEET_PER_CM, `${s} cm`));
  if (unitSystem === 'cm') {
    return some(
      n * FEET_PER_CM > max ? ok(n * FEET_PER_MM, `${s} mm`) : ok(n * FEET_PER_METER, `${s} m`),
    );
  }
  return [];
}

/** The likeliest of `otherReadings`, or null. */
export const otherReading = (
  input: string,
  unitSystem: UnitSystem,
  range: { min: number; max: number },
  kind: SizeKind = 'room',
  options: ParseOptions = {},
): Reading | null => otherReadings(input, unitSystem, range, kind, options)[0] ?? null;

/** One step of what a field shows, in feet: a whole inch, 0.01 ft, 0.1 in, 0.01 m, 0.1 cm. */
const displayStepFeet = (unitSystem: UnitSystem): number => {
  switch (unitSystem) {
    case 'ft-in':
      return 1 / 12;
    case 'in':
      return 1 / 120;
    case 'ft':
      return 0.01;
    case 'm':
      return 0.01 * FEET_PER_METER;
    case 'cm':
      return 0.1 * FEET_PER_CM;
  }
};

/**
 * A field's limits as it can show them: the minimum rounded up and the maximum rounded down to
 * what the unit system displays (a 1.9 ft maximum is `1'10"`, not `1'11"`), so the number in the
 * message is the number that is enforced, and anything the field accepts is shown exactly. If the
 * range is too small for that (rounding crosses over), the exact limits are kept.
 */
export function shownLimits(
  { min, max }: { min: number; max: number },
  unitSystem: UnitSystem,
): { min: number; max: number } {
  const step = displayStepFeet(unitSystem);
  const lo = Math.ceil(min / step - 1e-6) * step + 0;
  const hi = Math.floor(max / step + 1e-6) * step;
  return lo <= hi + 1e-9 ? { min: lo, max: hi } : { min, max };
}

/** `otherReading`'s length only (the room-size check's original form). */
export const suggestReading = (
  input: string,
  unitSystem: UnitSystem,
  range: { min: number; max: number },
  kind: SizeKind = 'room',
): number | null => otherReading(input, unitSystem, range, kind)?.feet ?? null;

/**
 * How to type a length in this unit system, with the user's own numbers where there are any
 * (`11 7` -> `11'7" or 11 7`), for the "couldn't read that" message.
 */
export function formatHint(input: string, unitSystem: UnitSystem): string {
  const nums = normalizeLength(input).match(/\d+(?:\.\d+)?/g) ?? [];
  const a = nums[0] ?? (unitSystem === 'cm' ? '250' : unitSystem === 'in' ? '75' : '11');
  const b = nums[1] ?? '6';
  switch (unitSystem) {
    case 'ft-in':
      return `${a}'${b}" or ${a} ${b}`;
    case 'ft':
      return `${a} ft or ${a}'${b}"`;
    case 'in':
      return `${a} in`;
    case 'm':
      return `${a} m`;
    case 'cm':
      return `${a} cm`;
  }
}

// --- Plan documents in other units ----------------------------------------------------------

/** One length from a document's unit to feet: the same factors `unitValueToFeet` uses. */
const TO_FEET: Record<Unit, (v: number) => number> = {
  ft: (v) => v,
  in: (v) => v / 12,
  m: (v) => v * FEET_PER_METER,
  cm: (v) => v * FEET_PER_CM,
};

/** One length from feet to a unit, rounded like `feetToUnitValue`. */
const FROM_FEET: Record<Unit, (feet: number) => number> = {
  ft: (f) => roundNum(f, 6),
  in: (f) => roundNum(f * 12, 4),
  m: (f) => roundNum(f / FEET_PER_METER, 6),
  cm: (f) => roundNum(f / FEET_PER_CM, 4),
};

/** The plan with every length passed through `f` and its unit set to `unit`. */
const mapLengths = (plan: Plan, f: (v: number) => number, unit: Unit): Plan => ({
  ...plan,
  unit,
  rooms: plan.rooms.map((r) => ({
    ...r,
    outline: r.outline.map((p) => ({ ...p, x: f(p.x), y: f(p.y) })),
    openings: r.openings.map((o) => ({ ...o, offset: f(o.offset), width: f(o.width) })),
  })),
  items: plan.items.map((i) => ({
    ...i,
    width: f(i.width),
    depth: f(i.depth),
    ...(i.cut ? { cut: { ...i.cut, width: f(i.cut.width), depth: f(i.cut.depth) } } : {}),
    ...(i.placement
      ? { placement: { ...i.placement, x: f(i.placement.x), y: f(i.placement.y) } }
      : {}),
  })),
});

/**
 * The plan in feet, the only unit the app holds (the last step of `loadPlan`). The same plan when
 * it already is. A plan without a display preference keeps showing its own unit: `in`, `m` or
 * `cm` becomes `settings.unitSystem`.
 */
export const toFeet = (plan: Plan): Plan => {
  if (plan.unit === 'ft') return plan;
  const out = mapLengths(plan, TO_FEET[plan.unit], 'ft');
  if (!plan.settings?.unitSystem) out.settings = { ...plan.settings, unitSystem: plan.unit };
  return out;
};

/** A plan in feet converted to `unit` for export (6 decimals for feet and metres, 4 otherwise). */
export const fromFeet = (plan: Plan, unit: Unit): Plan =>
  mapLengths(toFeet(plan), FROM_FEET[unit], unit);
