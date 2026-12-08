/**
 * What agents send, before the strict reader sees it: the common slips taken leniently, and a
 * description of the input's shape for usage analytics when a call fails.
 *
 * Accepted (each only where the intent is unambiguous; anything else is left for `loadPlan(...,
 * 'strict')` to report with its path):
 *
 * - a plan sent as a JSON string (`"plan": "{\"version\":4,...}"`) is parsed;
 * - a plan wrapped once more (`"plan": {"plan": {...}}`) is unwrapped;
 * - a plan with `rooms` or `items` and no `version` is read as version 4 (older formats have
 *   `roomDims`, which is left alone);
 * - `rooms`, `items` or a room's `openings` given as one object instead of a list become a list;
 * - numbers written as strings (`"12"`, `"3.5"`) in numeric fields become numbers;
 * - a room, opening or piece with no `id` gets one (`room-1`, `door-1`, `item-1`), as the planner
 *   does for its own data; an id that is present but invalid is still an error.
 *
 * For `read_plan`: a link wrapped in Markdown (`[text](url)`) or angle brackets, or with text
 * around it, is taken from the text; one without `https://` gets it; `link` or `href` are read
 * when `url` is missing.
 *
 * Pure: no SDK, no Worker APIs.
 */
import { PLAN_VERSION } from '../src/core/schema';
import type { LoadIssue } from '../src/core/load';
import { jsonSample, valueAt } from '../src/core/sample';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What was taken leniently, as a fixed vocabulary (analytics) with a sentence each (the reply). */
export const ACCEPTED = {
  json_string: 'the plan was a JSON string; it was parsed',
  nested_plan: 'the plan was wrapped in another "plan" key; it was unwrapped',
  version_default: `"version" was missing; it was read as version ${PLAN_VERSION}`,
  single_object: 'a list (rooms, items or openings) was a single object; it was read as a list',
  number_strings: 'numbers written as text were read as numbers',
  ids_filled: 'entries without an "id" were given one',
  url_extracted: 'the link was taken from the text around it',
  url_scheme: 'the link had no https://; it was added',
  url_alias: 'the link came in "link" or "href" rather than "url"',
} as const;
export type Accepted = keyof typeof ACCEPTED;

/** `Accepted` codes as reply lines (empty when nothing was taken leniently). */
export const acceptedLines = (accepted: Accepted[]): string[] =>
  accepted.length ? ['Read leniently:', ...accepted.map((a) => `- ${ACCEPTED[a]}.`)] : [];

const NUMBER_TEXT = /^\s*-?(\d+(\.\d*)?|\.\d+)\s*$/;

/** Numeric fields, by where they sit: `outline` points, openings, items and their parts. */
const NUMERIC = {
  point: ['x', 'y'],
  opening: ['wall', 'offset', 'width', 'swingAngle'],
  item: ['width', 'depth'],
  placement: ['x', 'y', 'rotation'],
  cut: ['width', 'depth'],
};

/**
 * The plan argument with common agent slips undone, and which. Never throws; never changes the
 * caller's value.
 */
export function lenientPlan(raw: unknown): { value: unknown; accepted: Accepted[] } {
  const accepted = new Set<Accepted>();
  let value = raw;
  if (typeof value === 'string' && /^\s*[[{]/.test(value)) {
    try {
      value = JSON.parse(value);
      accepted.add('json_string');
    } catch {
      return { value: raw, accepted: [] };
    }
  }
  if (isObject(value) && Object.keys(value).length === 1 && isObject(value.plan)) {
    value = value.plan;
    accepted.add('nested_plan');
  }
  if (!isObject(value)) return { value, accepted: [...accepted] };
  let doc: Json;
  try {
    doc = structuredClone(value);
  } catch {
    return { value, accepted: [...accepted] };
  }

  const num = (o: Json, keys: string[]) => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === 'string' && NUMBER_TEXT.test(v)) {
        o[k] = Number(v);
        accepted.add('number_strings');
      }
    }
  };
  const list = (o: Json, key: string) => {
    if (isObject(o[key])) {
      o[key] = [o[key]];
      accepted.add('single_object');
    }
  };

  num(doc, ['version']);
  if (!('version' in doc) && !('roomDims' in doc) && ('rooms' in doc || 'items' in doc)) {
    doc.version = PLAN_VERSION;
    accepted.add('version_default');
  }
  // Only a version 4 plan is touched further: older formats are migrated as written.
  if (doc.version !== PLAN_VERSION) return { value: doc, accepted: [...accepted] };

  list(doc, 'rooms');
  list(doc, 'items');
  const rooms = Array.isArray(doc.rooms) ? doc.rooms.filter(isObject) : [];
  const items = Array.isArray(doc.items) ? doc.items.filter(isObject) : [];
  for (const room of rooms) {
    if (Array.isArray(room.outline))
      for (const p of room.outline) if (isObject(p)) num(p, NUMERIC.point);
    list(room, 'openings');
    if (Array.isArray(room.openings)) {
      for (const o of room.openings) if (isObject(o)) num(o, NUMERIC.opening);
    }
  }
  for (const item of items) {
    num(item, NUMERIC.item);
    if (isObject(item.placement)) num(item.placement, NUMERIC.placement);
    if (isObject(item.cut)) num(item.cut, NUMERIC.cut);
  }

  // Missing ids, in the planner's style, clear of every id already used.
  const used = new Set<string>();
  const entities: { o: Json; kind: string }[] = [];
  for (const room of rooms) {
    entities.push({ o: room, kind: 'room' });
    if (Array.isArray(room.openings)) {
      for (const o of room.openings.filter(isObject)) {
        entities.push({ o, kind: o.kind === 'window' ? 'window' : 'door' });
      }
    }
  }
  for (const item of items) entities.push({ o: item, kind: 'item' });
  for (const { o } of entities) if (typeof o.id === 'string') used.add(o.id);
  const next: Record<string, number> = {};
  for (const e of entities) {
    if (e.o.id !== undefined) continue;
    let n = next[e.kind] ?? 1;
    while (used.has(`${e.kind}-${n}`)) n++;
    e.o.id = `${e.kind}-${n}`;
    used.add(e.o.id as string);
    next[e.kind] = n + 1;
    accepted.add('ids_filled');
  }
  return { value: doc, accepted: [...accepted] };
}

/** The first http(s) URL in a text: inside Markdown link syntax, angle brackets or prose. */
const URL_IN_TEXT = /https?:\/\/[^\s<>()"'`\]]+/i;

/**
 * The link argument of read_plan with common slips undone: a `link` or `href` key, a URL inside
 * Markdown or prose, a missing scheme.
 */
export function lenientUrl(args: Json): { url: unknown; accepted: Accepted[] } {
  const accepted: Accepted[] = [];
  let url = args.url;
  if (
    (url === undefined || url === '') &&
    (typeof args.link === 'string' || typeof args.href === 'string')
  ) {
    url = typeof args.link === 'string' ? args.link : args.href;
    accepted.push('url_alias');
  }
  if (typeof url !== 'string') return { url, accepted };
  const text = url.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return { url: text, accepted };
  const found = URL_IN_TEXT.exec(text)?.[0];
  if (found) return { url: found, accepted: [...accepted, 'url_extracted'] };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(text)) {
    return { url: `https://${text}`, accepted: [...accepted, 'url_scheme'] };
  }
  return { url, accepted };
}

// --- Diagnostics (analytics only, for a failed call) ---------------------------------------------
// The input's shape (keys, types, counts) and its failing paths and codes; `issueDiag` also gives
// the value received at each failing path. tools.ts adds a capped sample of the input itself.

/** The type of a value as JSON names it. */
const typeOf = (v: unknown): string =>
  v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

/** At most this many keys, each at most this long: keys are the caller's text. */
const MAX_KEYS = 12;
const MAX_KEY = 30;
const keysOf = (o: Json) =>
  Object.keys(o)
    .slice(0, MAX_KEYS)
    .map((k) => k.replace(/[^\x20-\x7e]/g, '').slice(0, MAX_KEY));

/** A list's length, or its type when it is not a list. */
const countOf = (v: unknown): number | string => (Array.isArray(v) ? v.length : typeOf(v));

/** The shape of a plan argument as sent: its type, top-level keys, version and list sizes. */
export function planShape(raw: unknown): Json {
  const shape: Json = { type: typeOf(raw) };
  if (typeof raw === 'string') shape.length = raw.length;
  const doc = isObject(raw) ? raw : null;
  if (!doc) return shape;
  shape.keys = keysOf(doc);
  shape.has_version = 'version' in doc;
  if ('version' in doc)
    shape.version = typeOf(doc.version) === 'number' ? doc.version : typeOf(doc.version);
  shape.has_unit = 'unit' in doc;
  shape.rooms = countOf(doc.rooms);
  shape.items = countOf(doc.items);
  const room = Array.isArray(doc.rooms) && isObject(doc.rooms[0]) ? doc.rooms[0] : null;
  if (room) shape.room_keys = keysOf(room);
  const item = Array.isArray(doc.items) && isObject(doc.items[0]) ? doc.items[0] : null;
  if (item) shape.item_keys = keysOf(item);
  return shape;
}

/** The shape of read_plan's arguments: which keys, and whether `url` looks like a plan link. */
export function urlShape(args: Json, siteHost: string): Json {
  const url = args.url;
  const shape: Json = { keys: keysOf(args), type: typeOf(url) };
  if (typeof url !== 'string') return shape;
  shape.length = url.length;
  let parsed: URL | null;
  try {
    parsed = new URL(url.trim());
  } catch {
    parsed = null;
  }
  shape.parses = parsed !== null;
  shape.has_scheme = /^\s*https?:\/\//i.test(url);
  if (!parsed) return shape;
  shape.host_kind =
    parsed.hostname === siteHost
      ? 'site'
      : /room-?planner/i.test(parsed.hostname)
        ? 'site_like'
        : parsed.hostname.endsWith('.workers.dev')
          ? 'workers_dev'
          : 'other';
  const hash = parsed.hash.slice(1);
  const key = /^([a-z]+)=/i.exec(hash)?.[1];
  shape.format = key ?? (parsed.searchParams.has('config') ? 'config' : hash ? 'hash' : 'none');
  shape.payload_length = key
    ? hash.length - key.length - 1
    : (parsed.searchParams.get('config')?.length ?? 0);
  return shape;
}

/** At most this many failing paths (and received values) per event. */
const MAX_PATHS = 5;

/**
 * The failing fields of an invalid plan, as paths (`plan.rooms.0.outline`) and issue codes. With
 * the document that was read (`doc`), also the value received at each of those paths, as JSON cut
 * to 120 characters (`error_values`, in the order of `error_paths`).
 */
export function issueDiag(
  issues: LoadIssue[],
  doc?: unknown,
): { error_paths: string[]; error_codes: string[]; error_values?: string[] } {
  const byPath = new Map<string, LoadIssue>();
  for (const issue of issues) {
    const path = ['plan', ...issue.path].join('.').slice(0, 80);
    if (!byPath.has(path)) byPath.set(path, issue);
  }
  const first = [...byPath].slice(0, MAX_PATHS);
  return {
    error_paths: first.map(([path]) => path),
    error_codes: [...new Set(issues.map((i) => i.code ?? 'integrity'))].sort(),
    ...(doc === undefined
      ? {}
      : { error_values: first.map(([, issue]) => jsonSample(valueAt(doc, issue.path))) }),
  };
}

// --- Explaining a failing field ------------------------------------------------------------------

/** The JSON Schema node for `path` under `schema` (lists through `items`, objects `properties`). */
export function schemaAt(schema: Json, path: (string | number)[]): Json | undefined {
  let node: Json | undefined = schema;
  for (const key of path) {
    if (!node) return undefined;
    node =
      typeof key === 'number'
        ? isObject(node.items)
          ? node.items
          : undefined
        : isObject(node.properties)
          ? (node.properties as Record<string, Json>)[key]
          : undefined;
  }
  return node;
}

const range = (node: Json): string => {
  const parts: string[] = [];
  if (typeof node.exclusiveMinimum === 'number') parts.push(`more than ${node.exclusiveMinimum}`);
  if (typeof node.minimum === 'number') parts.push(`at least ${node.minimum}`);
  if (typeof node.exclusiveMaximum === 'number') parts.push(`less than ${node.exclusiveMaximum}`);
  if (typeof node.maximum === 'number') parts.push(`at most ${node.maximum}`);
  return parts.length ? ` ${parts.join(' and ')}` : '';
};

/** What a schema node accepts, as a phrase: `a number more than 0 and at most 10000`. */
export function expectation(node: Json): string {
  if (Array.isArray(node.enum))
    return `one of ${node.enum.map((v) => JSON.stringify(v)).join(', ')}`;
  if ('const' in node) return JSON.stringify(node.const);
  const alternatives = (node.anyOf ?? node.oneOf) as Json[] | undefined;
  if (Array.isArray(alternatives)) return alternatives.map(expectation).join(' or ');
  switch (node.type) {
    case 'number':
      return `a number${range(node)}`;
    case 'integer':
      return `a whole number${range(node)}`;
    case 'boolean':
      return 'true or false';
    case 'string': {
      if (node.pattern === '^[A-Za-z0-9_-]{1,40}$')
        return 'text of 1 to 40 letters, digits, - or _';
      if (node.pattern === '^#[0-9a-fA-F]{6}$') return 'a colour "#rrggbb"';
      const max =
        typeof node.maxLength === 'number' ? ` of at most ${node.maxLength} characters` : '';
      return `text${max}`;
    }
    case 'array': {
      const min = typeof node.minItems === 'number' ? node.minItems : 0;
      const max = typeof node.maxItems === 'number' ? node.maxItems : undefined;
      const size = max === undefined ? (min ? ` of at least ${min}` : '') : ` of ${min} to ${max}`;
      return `a list${size}`;
    }
    case 'object': {
      const required = Array.isArray(node.required) ? (node.required as string[]) : [];
      return required.length ? `an object with ${required.join(', ')}` : 'an object';
    }
    default:
      return 'a valid value';
  }
}

/** What was received at a path, briefly: its type, or the number itself. */
export function received(doc: unknown, path: (string | number)[]): string {
  let v: unknown = doc;
  for (const key of path) {
    if (Array.isArray(v) && typeof key === 'number') v = v[key];
    else if (isObject(v) && typeof key === 'string') v = v[key];
    else return 'nothing';
  }
  if (v === undefined) return 'nothing (the field is missing)';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return `text (${v.length} characters)`;
  if (Array.isArray(v)) return `a list of ${v.length}`;
  return v === null ? 'null' : typeof v === 'object' ? 'an object' : String(v);
}
