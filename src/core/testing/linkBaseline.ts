/**
 * Test helper: the links (`#s=`, `#j=`, `#p=`) and the JSON export of every fixture, guide example
 * and starting plan, as sha256 and length. Run on main before rugs to write
 * __fixtures__/links-before-rugs.json; share/rugs.test.ts checks that this build reproduces every
 * one byte for byte.
 */
import { createHash } from 'node:crypto';
import { goldenCases } from './cases';
import { buildPlanUrl } from '../share/plan';
import { toReadable } from '../share/readable';
import { fromFeet } from '../units';
import { blankPlan, starterPlan, unitFor } from '../../lib/plans';
import type { Plan } from '../schema';

const BASE = 'https://room-planner.andrechek.com/';
const digest = (s: string) => ({
  sha256: createHash('sha256').update(s).digest('hex'),
  length: s.length,
});

export async function linkBaseline(): Promise<Record<string, Record<string, unknown>>> {
  const cases: [string, Plan][] = (await goldenCases()).map((c, i) => [`${i} ${c.name}`, c.plan]);
  cases.push(['starter', starterPlan()], ['blank', blankPlan()]);
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, plan] of cases) {
    out[name] = {
      s: digest(await buildPlanUrl(BASE, plan)),
      j: digest(await buildPlanUrl(BASE, plan, { compress: false })),
      p: digest(toReadable(plan)),
      json: digest(
        JSON.stringify(fromFeet(plan, unitFor(plan.settings?.unitSystem ?? 'ft-in')), null, 2),
      ),
    };
  }
  return out;
}
