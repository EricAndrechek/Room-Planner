/**
 * Edit links made by the MCP server (docs/design/plan-format.md, section 7, "Edit links").
 *
 * A link is the compact v4 form (`#s=`), the same the app writes. `editablePlan` (src/lib/plans.ts)
 * is the app's own answer to "how do I open this?": it accepts every valid plan and turns each
 * room to start at its top-left corner and the floor to start at the origin, which changes no
 * drawing. The server asks it, so a link always opens as the editor would store it.
 */
import type { Plan } from '../src/core/schema';
import { compact } from '../src/core/share/compact';
import { buildShareUrl } from '../src/core/share/link';
import { planLinkFacts, type PlanLinkFacts } from '../src/core/share/linkId';
import { editablePlan } from '../src/lib/plans';

/** An edit link the server made. */
export interface EditLink {
  url: string;
  /** The plan as the link holds it. */
  plan: Plan;
  /** Its plan's compact JSON length, format version and name length, for analytics. */
  facts: PlanLinkFacts;
}

/** The edit link for a plan (in feet) on `origin`, with what analytics records of its plan. */
export async function editLink(plan: Plan, origin: string): Promise<EditLink> {
  const editable = editablePlan(plan);
  // Unreachable for a plan that passed the schema (at least one room, three corners each).
  if (!editable.ok)
    throw new Error(`editablePlan refused a valid plan: ${editable.why.join(', ')}`);
  // Compacted once, for the link and its facts (buildPlanUrl's own steps).
  const json = compact(editable.plan);
  const url = await buildShareUrl(new URL('/', origin).toString(), json, { compress: true });
  return { url, plan: editable.plan, facts: planLinkFacts(editable.plan, undefined, json) };
}

/** The edit link for a plan (in feet) on `origin`. */
export async function planLink(plan: Plan, origin: string): Promise<string> {
  return (await editLink(plan, origin)).url;
}
