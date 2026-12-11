import { describe, expect, it } from 'vitest';
import { AGENTS_JSON_VERSION, agentsJson } from './agentsJson';
import { openApiSpec } from './openapi';

const SITE = 'https://room-planner.andrechek.com/';
const OPENAPI = 'https://room-planner.andrechek.com/openapi.json';

interface End {
  actionId: string;
  fieldPath: string;
}
interface Flow {
  id: string;
  title: string;
  description: string;
  actions: { id: string; sourceId: string; operationId: string }[];
  links: { origin: End; target: End }[];
  fields: {
    parameters: { name: string }[];
    requestBody?: unknown;
    responses: { success: unknown };
  };
}

const doc = agentsJson(SITE) as {
  agentsJson: string;
  info: { title: string; version: string; description: string };
  sources: { id: string; path: string }[];
  flows: Flow[];
};
const spec = openApiSpec(SITE) as {
  info: { version: string };
  paths: Record<string, Record<string, { operationId: string }>>;
  components: { schemas: Record<string, unknown> };
};

/** Every `$ref` in a value. */
const refs = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(refs)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) =>
          k === '$ref' && typeof v === 'string' ? [v] : refs(v),
        )
      : [];

describe('/.well-known/agents.json', () => {
  it('follows agents.json 0.1.0 and names /openapi.json as its one source', () => {
    expect(doc.agentsJson).toBe(AGENTS_JSON_VERSION);
    expect(doc.info.version).toBe(spec.info.version);
    expect(doc.sources).toEqual([
      expect.objectContaining({ id: 'room_planner_api', path: OPENAPI }),
    ]);
  });

  it('has a flow for each operation of the API, each calling an operation that exists', () => {
    const ops = Object.values(spec.paths).flatMap((p) =>
      Object.values(p).map((o) => o.operationId),
    );
    expect(doc.flows.map((f) => f.actions[0]!.operationId).sort()).toEqual([...ops].sort());
    for (const flow of doc.flows) {
      expect(flow.id).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(flow.actions).toHaveLength(1);
      const [action] = flow.actions;
      expect(action!.sourceId).toBe('room_planner_api');
      expect(action!.id).toMatch(/^[a-z]+(_[a-z]+)*$/);
      // Links run from the flow's inputs to that action.
      for (const link of flow.links) {
        expect(link.origin.actionId).toBe(flow.id);
        expect(link.target.actionId).toBe(action!.id);
      }
      expect(flow.links.length).toBe(
        flow.fields.parameters.length + (flow.fields.requestBody ? 1 : 0),
      );
    }
  });

  it('points every schema into /openapi.json, at a schema that is there', () => {
    const all = refs(doc.flows);
    expect(all.length).toBeGreaterThan(0);
    for (const ref of all) {
      expect(ref.startsWith(`${OPENAPI}#/components/schemas/`), ref).toBe(true);
      expect(spec.components.schemas).toHaveProperty(ref.split('/').pop()!);
    }
  });

  it('only describes: no instructions to whoever reads it', () => {
    const text = [doc.info.description, ...doc.flows.flatMap((f) => [f.title, f.description])];
    for (const t of text) {
      expect(t, t).not.toMatch(/\b(you|your|should|must|never|always|give the user)\b/i);
    }
  });
});
