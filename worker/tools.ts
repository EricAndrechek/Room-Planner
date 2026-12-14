/**
 * What the MCP tools compute, without the protocol (docs/design/plan-format.md, section 7). Every
 * tool takes or returns a whole plan; the server keeps nothing between calls. Agent input is read
 * with `loadPlan(..., 'strict')`, so a mistake comes back as a tool error that names the field.
 * Plans go back in the unit the agent wrote, and every distance in a message is in the plan's
 * display unit.
 *
 * Pure: no SDK, no Worker APIs. The server (mcp.ts), the unit tests and the e2e tests call it.
 */
import * as z from 'zod/mini';
import { checkLayout, groupIssues, type Issue, type IssueCode } from '../src/core/check';
import { isRectangle, outlineArea, roomBounds } from '../src/core/geometry/walls';
import { formatIssues, loadPlan, type LoadIssue } from '../src/core/load';
import { PLAN_VERSION, Plan, UNITS, type Unit, type UNIT_SYSTEMS } from '../src/core/schema';
import { readPlanLink } from '../src/core/share/plan';
import { linkRef, type LinkRef, type PlanLinkFacts } from '../src/core/share/linkId';
import { readReadableLink } from '../src/core/share/readable';
import {
  FEET_PER_CM,
  FEET_PER_INCH,
  FEET_PER_METER,
  feetToDisplay,
  fromFeet,
  roundNum,
} from '../src/core/units';
import { doorConnections, roomName } from '../src/core/floor';
import { jsonSample, rawSample } from '../src/core/sample';
import { editLink, type EditLink } from './link';
import {
  acceptedLines,
  expectation,
  issueDiag,
  lenientPlan,
  lenientUrl,
  planShape,
  received,
  schemaAt,
  urlShape,
  type Accepted,
} from './input';

type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export { type Issue, type IssueCode };

/**
 * What a tool returns: text for the model and plain clients, data for the rest. The plan viewer
 * (viewer/app.ts) draws `structured.plan` and marks `structured.issues` itself, so no drawing is
 * made here.
 */
export interface ToolOutcome {
  /**
   * The text content. A link, when there is one, is its last line, alone, as Markdown link text
   * (`[Open <plan> in Room Planner](url)`), a ready-made link a client can show as is.
   */
  text: string;
  /** `structuredContent`. */
  structured?: Record<string, unknown>;
  isError?: boolean;
  /** For an invalid plan: one line per problem, `path: message` (the REST API's `errors`). */
  details?: string[];
  /**
   * For usage analytics (analytics.ts). A call that worked: counts only, never names, labels or
   * coordinates. A call that failed: also `diag`, which holds what failed.
   */
  stats: ToolStats;
}

/** Why a call failed, as a fixed vocabulary. */
export type ErrorKind =
  | 'missing_plan'
  | 'invalid_plan'
  | 'newer_version'
  | 'bad_argument'
  | 'missing_url'
  | 'bad_url'
  | 'no_plan_in_link'
  | 'damaged_link'
  // REST API only (api.ts).
  | 'bad_json'
  | 'too_large';

export interface ToolStats {
  errorKind?: ErrorKind;
  /** Whether an edit link was made (always, for a valid plan). */
  editable?: boolean;
  rooms?: number;
  items?: number;
  unit?: string;
  issues?: Issue[];
  /** What was taken leniently (input.ts), on any call. */
  accepted?: Accepted[];
  /**
   * The edit link the call made, as its id (src/core/share/linkId.ts: a hash that cannot be turned
   * back into the plan), its lengths, and its plan's compact JSON length, format version and name
   * length, so opens of it can be counted. Never the link or the name.
   */
  link?: LinkRef & PlanLinkFacts;
  /** `read_plan`: the id and lengths of the link it was given and read, and its plan's version. */
  readLink?: LinkRef & { plan_version?: number };
  /**
   * For a failed call only: which fields failed (`error_paths`, `error_codes`), the value received
   * at each (`error_values`), the shape of the input (`input_shape`: keys, types and counts) and
   * the input itself, cut to 2,000 characters (`input_sample`), so the failure can be reproduced.
   * Never set on a call that worked.
   */
  diag?: Record<string, unknown>;
}

/** The link a call made, for `ToolStats`: its id and lengths, and its plan's (never content). */
const madeLink = async (made: EditLink) => {
  const ref = await linkRef(made.url);
  return ref ? { ...ref, ...made.facts } : undefined;
};

/** The link `read_plan` read: its id and lengths, and the format version its plan was in. */
const readLinkStat = async (href: string, version: number) => {
  const ref = await linkRef(href);
  return ref ? { ...ref, plan_version: version } : undefined;
};

const planStats = (plan: Plan, unit: string, issues: Issue[]): ToolStats => ({
  rooms: plan.rooms.length,
  items: plan.items.length,
  unit,
  issues,
});

// --- Input schemas -----------------------------------------------------------------------------

let planJsonSchema: Record<string, unknown> | null = null;

/** The plan's JSON Schema as agents see it: fields with defaults are optional. */
export const planSchema = (): Record<string, unknown> => {
  if (!planJsonSchema) {
    const { $schema: _, ...schema } = z.toJSONSchema(Plan, { io: 'input' }) as Record<
      string,
      unknown
    >;
    planJsonSchema = schema;
  }
  return planJsonSchema;
};

// --- Reading a plan from an agent ----------------------------------------------------------------

const FEET_PER_UNIT: Record<Unit, number> = {
  ft: 1,
  in: FEET_PER_INCH,
  m: FEET_PER_METER,
  cm: FEET_PER_CM,
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Keys in `value` that the schema does not name, as `path.to.key`. The schema is loose (unknown
 * keys survive a load), which for an agent usually means a typo, so each is reported.
 */
export function unknownFields(
  value: unknown,
  schema: Json = planSchema(),
  path = 'plan',
): string[] {
  if (Array.isArray(value) && isObject(schema.items)) {
    return value.flatMap((v, i) => unknownFields(v, schema.items as Json, `${path}.${i}`));
  }
  if (!isObject(value) || !isObject(schema.properties)) return [];
  const props = schema.properties as Record<string, Json>;
  return Object.entries(value).flatMap(([key, v]) =>
    key in props ? unknownFields(v, props[key], `${path}.${key}`) : [`${path}.${key}`],
  );
}

export type ReadInput =
  | {
      ok: true;
      plan: Plan;
      unit: Unit;
      unitSystem: UnitSystem;
      warnings: Issue[];
      /** What was taken leniently (input.ts). */
      accepted: Accepted[];
    }
  | { ok: false; outcome: ToolOutcome };

const failure = (
  text: string,
  errorKind: ErrorKind,
  details?: string[],
  extra: Pick<ToolStats, 'diag' | 'accepted'> = {},
): ToolOutcome => ({
  text,
  isError: true,
  ...(details ? { details } : {}),
  stats: { errorKind, ...extra },
});

const fail = (
  text: string,
  errorKind: ErrorKind,
  details?: string[],
  extra?: Pick<ToolStats, 'diag' | 'accepted'>,
): { ok: false; outcome: ToolOutcome } => ({
  ok: false,
  outcome: failure(text, errorKind, details, extra),
});

/**
 * A failed call's outcome with the input that failed (`input_sample`: the tool's arguments as
 * JSON, cut to 2,000 characters), for analytics. Only ever called on a failure.
 */
const withInput = (outcome: ToolOutcome, input: unknown): ToolOutcome => ({
  ...outcome,
  stats: { ...outcome.stats, diag: { ...outcome.stats.diag, input_sample: rawSample(input) } },
});

/**
 * The smallest valid plan, for error replies: a 10 x 12 ft room with a bed against its top wall.
 * worker/input.test.ts checks that it loads.
 */
export const EXAMPLE_PLAN =
  '{"version":4,"unit":"ft","rooms":[{"id":"room","outline":[{"x":0,"y":0},{"x":10,"y":0},{"x":10,"y":12},{"x":0,"y":12}]}],"items":[{"id":"bed","label":"Bed","width":5,"depth":6.7,"placement":{"x":5,"y":3.35}}]}';
const EXAMPLE_LINE = `A minimal valid plan (a 10 x 12 ft room with one bed): ${EXAMPLE_PLAN}`;

/** An invalid plan's problems, one `plan.path: message` line each. */
const invalidLines = (issues: LoadIssue[]): string[] =>
  formatIssues(issues.map((i) => ({ ...i, path: i.path.length ? ['plan', ...i.path] : i.path })));

/**
 * The problems for the model: each failing field with what it expects, what it received (when the
 * document is at hand) and, where the schema has one, what the field is; then a minimal valid plan
 * to compare against. Zod's own messages are bare ("Invalid input": zod/mini loads no locale), so
 * the expectation comes from the plan's JSON Schema.
 */
const describeInvalid = (issues: LoadIssue[], doc?: unknown): string => {
  const lines = issues.map((issue) => {
    const where = issue.path.length ? ['plan', ...issue.path].join('.') : 'plan';
    const node =
      issue.code && issue.code !== 'not_a_plan' ? schemaAt(planSchema(), issue.path) : undefined;
    if (!node) return `${where}: ${issue.message}`;
    const about =
      typeof node.description === 'string' ? ` (${node.description.replace(/\.$/, '')}.)` : '';
    const got = doc === undefined ? '' : `; received ${received(doc, issue.path)}`;
    return `${where}: expected ${expectation(node)}${got}${about}`;
  });
  const shown = lines.slice(0, 20);
  const more = lines.length > shown.length ? [`... and ${lines.length - shown.length} more.`] : [];
  return ['The plan is not valid:', ...shown.map((l) => `- ${l}`), ...more, EXAMPLE_LINE].join(
    '\n',
  );
};

const kindOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'string' ? 'text' : typeof v;

/** The display unit of a plan in feet (`ft-in` when it names none). */
export const displayUnitOf = (plan: Plan): UnitSystem => plan.settings?.unitSystem ?? 'ft-in';

/** An agent's `plan` argument, checked strictly. The plan comes back in feet. */
export function readPlanInput(raw: unknown): ReadInput {
  if (raw === undefined) {
    return fail(
      `Missing argument "plan": the whole plan document, {version: ${PLAN_VERSION}, unit, rooms, items}.\n${EXAMPLE_LINE}`,
      'missing_plan',
      undefined,
      { diag: { input_shape: planShape(raw) } },
    );
  }
  const { value, accepted } = lenientPlan(raw);
  const result = loadPlan(value, 'strict');
  if (!result.ok) {
    const diag = (issues: LoadIssue[] = []) => ({
      diag: { ...(issues.length ? issueDiag(issues, value) : {}), input_shape: planShape(raw) },
      accepted,
    });
    if (result.reason === 'newer') {
      return fail(
        `This plan is version ${result.version}; this server reads plan versions up to ${PLAN_VERSION}. Send "version": ${PLAN_VERSION}.`,
        'newer_version',
        undefined,
        diag(),
      );
    }
    const notAPlan = result.issues.length === 1 && result.issues[0]!.code === 'not_a_plan';
    const text = notAPlan
      ? `The plan is not valid: "plan" is ${kindOf(value)}, and a plan is a JSON object {version: ${PLAN_VERSION}, unit, rooms, items}.\n${EXAMPLE_LINE}`
      : describeInvalid(result.issues, value);
    return fail(text, 'invalid_plan', invalidLines(result.issues), diag(result.issues));
  }
  const unit =
    isObject(value) && UNITS.includes(value.unit as Unit) ? (value.unit as Unit) : result.plan.unit;
  const warnings: Issue[] = unknownFields(value).map((path) => ({
    code: 'unknown_field',
    severity: 'warning',
    message: `${path} is not a field of the plan format; it was kept but has no effect. Check its spelling.`,
    ids: [],
  }));
  return {
    ok: true,
    plan: result.plan,
    unit,
    unitSystem: displayUnitOf(result.plan),
    warnings,
    accepted,
  };
}

// --- Describing a plan ---------------------------------------------------------------------------

const isMetric = (u: UnitSystem) => u === 'm' || u === 'cm';

const areaText = (sqft: number, unitSystem: UnitSystem): string =>
  isMetric(unitSystem)
    ? `${roundNum(sqft / (FEET_PER_METER * FEET_PER_METER), 1)} m²`
    : `${roundNum(sqft, 1)} sq ft`;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const nameList = (names: string[]): string =>
  names.length <= 5
    ? names.join(', ')
    : `${names.slice(0, 5).join(', ')} and ${names.length - 5} more`;

/**
 * One paragraph: each room's size and area, its openings, the doors between rooms, and where the
 * pieces are (with how many of them are rugs).
 */
export function summarize(
  plan: Plan,
  unitSystem: UnitSystem = displayUnitOf(plan),
  { name = true }: { name?: boolean } = {},
): string {
  const len = (feet: number) => feetToDisplay(feet, unitSystem);
  const rooms = plan.rooms.map((room) => {
    const name = roomName(plan, room);
    const doors = room.openings.filter((o) => o.kind === 'door').length;
    const windows = room.openings.length - doors;
    const openings = `${count(doors, 'door')} and ${count(windows, 'window')}`;
    if (isRectangle(room)) {
      const b = roomBounds(room);
      const w = b.right - b.left;
      const d = b.bottom - b.top;
      return `${name} is ${len(w)} × ${len(d)} (${areaText(w * d, unitSystem)}) with ${openings}.`;
    }
    return `${name} has ${room.outline.length} corners and ${areaText(outlineArea(room), unitSystem)}, with ${openings}.`;
  });
  const between = doorConnections(plan).map(
    ({ room, other }) => `${roomName(plan, room)} to ${roomName(plan, other)}`,
  );
  const placed = plan.items.filter((i) => i.placement && !i.hidden);
  const hidden = plan.items.filter((i) => i.placement && i.hidden);
  const aside = plan.items.filter((i) => !i.placement);
  const rugs = placed.filter((i) => i.rug).length;
  const pieces = [
    `${count(placed.length, 'piece')} placed${rugs ? ` (${count(rugs, 'rug')}, under the furniture)` : ''}.`,
  ];
  if (hidden.length) pieces.push(`Hidden: ${nameList(hidden.map((i) => i.label || i.id))}.`);
  if (aside.length) pieces.push(`Set aside: ${nameList(aside.map((i) => i.label || i.id))}.`);
  const head = plan.rooms.length > 1 ? [`${count(plan.rooms.length, 'room')}.`] : [];
  const doors = between.length ? [`Doors between rooms: ${nameList(between)}.`] : [];
  return [...(name ? [`"${plan.name}":`] : []), ...head, ...rooms, ...doors, ...pieces].join(' ');
}

/** Entity ids listed for a group of issues, at most this many issues' worth. */
const IDS_SHOWN = 4;

/**
 * The issues for the model, grouped (the same message ten times is one line, `×10`), errors
 * first, each with its code and the ids it names.
 */
export const issueLines = (issues: Issue[]): string[] => {
  if (issues.length === 0) return ['No layout issues.'];
  const by = (sev: Issue['severity']) => issues.filter((i) => i.severity === sev).length;
  const counts = [
    count(by('error'), 'error'),
    count(by('warning'), 'warning'),
    `${by('info')} info`,
  ].filter((c) => !c.startsWith('0 '));
  return [
    `${count(issues.length, 'issue')} (${counts.join(', ')}):`,
    ...groupIssues(issues).map((g) => {
      const ids = g.ids
        .slice(0, IDS_SHOWN)
        .map((l) => l.join(', '))
        .filter(Boolean);
      const more = g.ids.length > IDS_SHOWN ? '; …' : '';
      const refs = ids.length ? `: ${ids.join('; ')}${more}` : '';
      return `- ${g.severity}${g.count > 1 ? ` ×${g.count}` : ''}: ${g.message} (${g.code}${refs})`;
    }),
  ];
};

/** Distances in the agent's unit converted to feet. */
const toFeet = (value: number, unit: Unit) => value * FEET_PER_UNIT[unit];

// --- Tools ---------------------------------------------------------------------------------------

/** `create_plan`: check a plan and make its edit link. */
export async function createPlan(args: { plan?: unknown }, origin: string): Promise<ToolOutcome> {
  const input = readPlanInput(args.plan);
  if (!input.ok) return withInput(input.outcome, args);
  const { plan, unit, unitSystem, warnings, accepted } = input;
  const issues = [...warnings, ...checkLayout(plan, { unitSystem })];
  const summary = summarize(plan, unitSystem);
  const made = await editLink(plan, origin);
  const url = made.url;
  return {
    text: [
      summary,
      ...acceptedLines(accepted),
      ...issueLines(issues),
      ...linkLines(plan.name, url),
    ].join('\n'),
    structured: { plan: fromFeet(plan, unit), issues, summary, url, editable: true },
    stats: {
      ...planStats(plan, unit, issues),
      editable: true,
      accepted,
      link: await madeLink(made),
    },
  };
}

/** Text for a Markdown link: brackets and backslashes escaped, on one line. */
const linkText = (text: string) => text.replace(/\s+/g, ' ').replace(/([\\[\]])/g, '\\$1');

/** The link as Markdown link text, `[Open <plan name> in Room Planner](url)`. */
export const markdownLink = (name: string, url: string): string =>
  `[${linkText(`Open ${name.trim() || 'the plan'} in Room Planner`)}](${url})`;

/**
 * The link as text: last, alone on its line, as Markdown link text, so a client that shows only text shows it whole.
 */
const linkLines = (name: string, url: string): string[] => [
  'Link to the plan in Room Planner (the whole plan is in the URL):',
  markdownLink(name, url),
];

/** `check_layout`: every layout problem, no link and no drawing. */
export function checkPlan(args: { plan?: unknown; minClearance?: unknown }): ToolOutcome {
  const input = readPlanInput(args.plan);
  if (!input.ok) return withInput(input.outcome, args);
  const { plan, unit, unitSystem, warnings, accepted } = input;
  const mc =
    typeof args.minClearance === 'string' && /^\s*\d+(\.\d*)?\s*$/.test(args.minClearance)
      ? Number(args.minClearance)
      : args.minClearance;
  if (mc !== undefined && (typeof mc !== 'number' || !Number.isFinite(mc) || mc < 0)) {
    return withInput(
      failure(
        "minClearance must be a number of 0 or more, in the plan's unit.",
        'bad_argument',
        undefined,
        {
          accepted,
          diag: {
            error_paths: ['minClearance'],
            error_values: [jsonSample(args.minClearance)],
            input_shape: { type: typeof mc },
          },
        },
      ),
      args,
    );
  }
  const minClearance = typeof mc === 'number' ? toFeet(mc, unit) : undefined;
  const issues = [...warnings, ...checkLayout(plan, { unitSystem, minClearance })];
  const ok = !issues.some((i) => i.severity !== 'info');
  const summary = summarize(plan, unitSystem);
  return {
    text: [summary, ...acceptedLines(accepted), ...issueLines(issues)].join('\n'),
    structured: { ok, issues, summary },
    stats: { ...planStats(plan, unit, issues), accepted },
  };
}

/** The unit a plan read from a link goes back in: the one it displays in. */
const unitOfDisplay = (u: UnitSystem): Unit => (u === 'ft-in' ? 'ft' : u);

/** `read_plan`: the plan in a Room Planner link of any format. */
export async function readPlan(
  args: Record<string, unknown>,
  origin: string,
): Promise<ToolOutcome> {
  const site = new URL(origin);
  const looksLike = `A Room Planner link looks like ${site.origin}/#s=… : the whole plan is encoded after #s=, #j= or #p= (or in ?config= on older links).`;
  const { url, accepted } = lenientUrl(args);
  // On a failure: the link as it was received (the arguments, when `url` is not text).
  const extra = () => ({
    accepted,
    diag: {
      input_shape: urlShape({ ...args, url }, site.hostname),
      input_sample: rawSample(typeof args.url === 'string' ? args.url : args),
    },
  });
  if (typeof url !== 'string' || !url.trim()) {
    return failure(
      `Missing argument "url": the whole Room Planner link, as given. ${looksLike}`,
      'missing_url',
      undefined,
      extra(),
    );
  }
  let href: string;
  try {
    href = new URL(url.trim()).toString();
  } catch {
    return failure(
      `This is not a URL (${url.trim().length} characters received, no https:// address in them). ${looksLike}`,
      'bad_url',
      undefined,
      extra(),
    );
  }
  const result = await readPlanLink(href);
  if (!result.ok) {
    const text =
      result.reason === 'none'
        ? `This link has no plan in it. ${looksLike}`
        : result.reason === 'damaged'
          ? `The plan in this link is incomplete or damaged, most likely cut off when it was copied: the link received is ${href.length} characters long. The full link is needed.`
          : result.reason === 'newer'
            ? `This link holds a plan of version ${result.version}; this server reads versions up to ${PLAN_VERSION}.`
            : 'issues' in result
              ? describeInvalid(result.issues)
              : 'This link has no plan in it.';
    const kind: ErrorKind =
      result.reason === 'none'
        ? 'no_plan_in_link'
        : result.reason === 'damaged'
          ? 'damaged_link'
          : result.reason === 'newer'
            ? 'newer_version'
            : 'invalid_plan';
    const issues = 'issues' in result ? result.issues : [];
    const base = extra();
    return failure(text, kind, issues.length ? invalidLines(issues) : undefined, {
      ...base,
      diag: { ...(issues.length ? issueDiag(issues) : {}), ...base.diag },
    });
  }
  const plan = result.plan;
  const unitSystem = displayUnitOf(plan);
  const issues = checkLayout(plan, { unitSystem });
  const summary = summarize(plan, unitSystem);
  // What the link said that the planner could not use: a readable link's statements it skipped,
  // and what loading changed (a door clamped onto its wall, a piece without a size dropped).
  const readable = readReadableLink(href);
  const notes = [
    ...(readable.status === 'ok' ? readable.notes : []),
    // Ids are filled in for every link that has none (readable links never do): not news.
    ...result.repairs.filter((r) => !/: given the id "/.test(r)),
  ];
  // A fresh link on this site, never whatever host the link named.
  const made = await editLink(plan, origin);
  const link = made.url;
  const noteLines = notes.length
    ? ['Not understood or changed when the link was read:', ...notes.map((n) => `- ${n}`)]
    : [];
  return {
    text: [
      summary,
      ...acceptedLines(accepted),
      ...noteLines,
      ...issueLines(issues),
      ...linkLines(plan.name, link),
    ].join('\n'),
    structured: {
      plan: fromFeet(plan, unitOfDisplay(unitSystem)),
      issues,
      summary,
      url: link,
      editable: true,
      ...(notes.length ? { notes } : {}),
    },
    stats: {
      ...planStats(plan, unitOfDisplay(unitSystem), issues),
      editable: true,
      ...(accepted.length ? { accepted } : {}),
      link: await madeLink(made),
      readLink: await readLinkStat(href, result.from),
    },
  };
}

// --- The plan as Markdown, for assistants that browse ------------------------------------------

const SECTIONS: { severity: Issue['severity']; title: string }[] = [
  { severity: 'error', title: 'Errors' },
  { severity: 'warning', title: 'Warnings' },
  { severity: 'info', title: 'Tight gaps (6 in to 2 ft: too narrow to walk through)' },
];

/**
 * `GET /api/plan` for an assistant that opens web pages (ChatGPT, Claude, Perplexity browsing):
 * the plan in a link checked, as Markdown. Its summary, the issues grouped by severity, what to do
 * next, and the link. `check` is the address that checks a readable link.
 */
export function planMarkdown(outcome: ToolOutcome, origin: string): string {
  const checkUrl = `${new URL('/api/plan', origin).toString()}?p=<the text after #p= in your link>`;
  if (outcome.isError) {
    return [
      '# Room Planner could not read this plan',
      '',
      outcome.text,
      '',
      `To check the link again: ${checkUrl} (or ?url=<the whole link, URL-encoded>).`,
      '',
    ].join('\n');
  }
  const s = outcome.structured as {
    plan: Plan;
    issues: Issue[];
    summary: string;
    url: string;
    notes?: string[];
  };
  const name = s.plan.name?.trim() || 'Plan';
  const out = [`# ${name}`, '', s.summary.replace(`"${s.plan.name}": `, ''), ''];
  if (s.notes?.length) {
    out.push('## Not understood in the link', '', ...s.notes.map((n) => `- ${n}`), '');
  }
  const groups = groupIssues(s.issues);
  const blocking = s.issues.filter((i) => i.severity !== 'info').length + (s.notes?.length ?? 0);
  if (blocking === 0) {
    out.push(
      `No overlaps, blocked doors or pieces outside ${s.plan.rooms.length > 1 ? 'the rooms' : 'the room'}.`,
      '',
    );
  }
  for (const { severity, title } of SECTIONS) {
    const list = groups.filter((g) => g.severity === severity);
    if (!list.length) continue;
    out.push(`## ${title}`, '');
    for (const g of list) out.push(`- ${g.count > 1 ? `×${g.count} ` : ''}${g.message}`);
    out.push('');
  }
  out.push('## Next', '');
  if (blocking > 0) {
    out.push(
      `Positions above are piece centres (x to the right, y down, in the plan's unit). To re-check after changes: ${checkUrl}`,
      '',
    );
  } else {
    out.push(
      'The layout checks out. Link to the plan in Room Planner (the whole plan is in the URL):',
      '',
      markdownLink(name, s.url),
      '',
    );
  }
  return out.join('\n');
}
