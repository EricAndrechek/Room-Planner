import type { APIRoute } from 'astro';
import { agentsJson } from '../../lib/agentsJson';

/** /.well-known/agents.json: the REST API's flows, from the OpenAPI document (src/lib/agentsJson.ts). */
export const GET: APIRoute = ({ site }) =>
  new Response(
    `${JSON.stringify(agentsJson((site ?? new URL('http://localhost')).toString()), null, 2)}\n`,
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
