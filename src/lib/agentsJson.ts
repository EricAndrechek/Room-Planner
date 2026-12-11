/**
 * /.well-known/agents.json (src/pages/.well-known/agents.json.ts): the REST API's flows in
 * Wildcard's agents.json 0.1.0 (https://github.com/wild-card-ai/agents-json), a layer over OpenAPI.
 * Built at build time from the OpenAPI document (openapi.ts), so it can't drift from /openapi.json:
 * the operations, their parameters, request bodies, response schemas, examples and the version all
 * come from it, and every schema points into /openapi.json rather than copying it.
 *
 * Descriptive only: what each flow does, takes and returns. The flow titles are the operations'
 * summaries; the descriptions here say what happens, never what a caller should do.
 */
import { PATHS } from '../../scripts/discovery.mjs';
import { openApiSpec } from './openapi';

/** The agents.json version this file follows. */
export const AGENTS_JSON_VERSION = '0.1.0';

const SOURCE_ID = 'room_planner_api';

/** The flows: one per real use of the API, each one operation. */
const FLOWS = [
  {
    id: 'create_plan_link',
    operationId: 'createPlanLink',
    description:
      'Turns a plan (rooms, doors, windows and furniture, version 4 of the plan format) into a link that opens it in Room Planner in a browser, where it can be edited, measured, exported and shared. The response holds the link, the plan as normalised, the layout issues found and a one-paragraph summary.',
  },
  {
    id: 'read_plan_link',
    operationId: 'readPlanLink',
    description:
      'Reads the plan in a Room Planner link (the whole link, or the text after #s= or #p=) and checks it. The response holds the plan, its layout issues, a summary, what the link held that could not be used, and a fresh link to the same plan.',
  },
  {
    id: 'check_plan_layout',
    operationId: 'checkLayout',
    description:
      "Checks a plan for layout problems: overlapping pieces, pieces outside every room, furniture in a door's swing or doorway, overlapping rooms, windows between rooms and narrow gaps. The response says whether there is any error or warning, lists the issues and summarises the plan.",
  },
] as const;

type Json = Record<string, unknown>;

interface Operation {
  operationId: string;
  summary: string;
  parameters?: {
    name: string;
    schema?: { type?: string };
    description?: string;
    required?: boolean;
  }[];
  requestBody?: { required?: boolean; content: Record<string, { schema: Json; example?: Json }> };
  responses: Record<string, { content?: Record<string, { schema: Json }> }>;
}

/** Point the document's own `#/components/...` references at /openapi.json. */
const absolute = (value: unknown, openapiUrl: string): unknown => {
  if (Array.isArray(value)) return value.map((v) => absolute(v, openapiUrl));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === '$ref' && typeof v === 'string' && v.startsWith('#')
          ? `${openapiUrl}${v}`
          : absolute(v, openapiUrl),
      ]),
    );
  }
  return value;
};

/** The agents.json document for the site at `site`. */
export function agentsJson(site: string): Json {
  const spec = openApiSpec(site) as {
    info: { title: string; version: string };
    paths: Record<string, Record<string, Operation>>;
  };
  const origin = new URL('/', site).toString().replace(/\/$/, '');
  const openapiUrl = `${origin}${PATHS.openapi}`;
  const operations = new Map(
    Object.values(spec.paths)
      .flatMap((methods) => Object.values(methods))
      .map((op) => [op.operationId, op]),
  );

  const flows = FLOWS.map((flow) => {
    const op = operations.get(flow.operationId);
    if (!op)
      throw new Error(`agents.json: no operation ${flow.operationId} in the OpenAPI document`);
    const action = flow.operationId.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    const parameters = (op.parameters ?? []).map((p) => ({
      name: p.name,
      type: p.schema?.type ?? 'string',
      description: p.description ?? '',
      required: p.required ?? false,
    }));
    const body = op.requestBody?.content['application/json'];
    const success = op.responses['200']?.content?.['application/json']?.schema;
    // The flow's inputs go to the operation as they are.
    const links = [
      ...parameters.map((p) => ({
        origin: { actionId: flow.id, fieldPath: `parameters.${p.name}` },
        target: { actionId: action, fieldPath: `parameters.${p.name}` },
      })),
      ...(body
        ? [
            {
              origin: { actionId: flow.id, fieldPath: 'requestBody' },
              target: { actionId: action, fieldPath: 'requestBody' },
            },
          ]
        : []),
    ];
    return {
      id: flow.id,
      title: op.summary,
      description: flow.description,
      actions: [{ id: action, sourceId: SOURCE_ID, operationId: flow.operationId }],
      links,
      fields: {
        parameters,
        ...(body
          ? {
              requestBody: {
                content: {
                  'application/json': {
                    schema: absolute(body.schema, openapiUrl),
                    ...(body.example ? { example: body.example } : {}),
                  },
                },
                required: op.requestBody?.required ?? false,
              },
            }
          : {}),
        responses: { success: absolute(success ?? { type: 'object' }, openapiUrl) },
      },
    };
  });

  return {
    agentsJson: AGENTS_JSON_VERSION,
    info: {
      title: spec.info.title,
      version: spec.info.version,
      description: `The ${spec.info.title} as flows: turning a plan into a link that opens it in Room Planner for editing, reading and checking the plan in a Room Planner link, and checking a plan for layout problems. Free, with no account and no key; nothing is kept between calls, so each call carries the whole plan.`,
    },
    sources: [{ id: SOURCE_ID, path: openapiUrl, description: spec.info.title }],
    flows,
  };
}
