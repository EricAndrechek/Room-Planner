/**
 * A plan link's id, for analytics: the first 12 hex digits of the SHA-256 of the text in the link
 * that holds the plan. The planner and the Worker both compute it (Web Crypto, in browsers,
 * Workers and Node), so a link the MCP server made, the Share dialog made or a person wrote can be
 * counted when it is opened, without the link itself being sent. The id cannot be turned back into
 * the plan; it only matches a link that is already known. Next to it go lengths and a version,
 * never content: the link's and its plan text's lengths (`linkRef`), and the length of the plan's
 * compact JSON, its format version and its name's length (`planLinkFacts`).
 *
 * The text is read in the order `readSharePayload` (link.ts) reads a link: `#p=`, then `#plan=` or
 * `?plan=`, then `#s=` or `#j=`, then `?config=`. Percent-encoding is undone first, so a link a chat
 * app re-encoded keeps its id.
 */
import type { Plan } from '../schema';
import { detectVersion } from '../version';
import { compact } from './compact';
import { HASH_KEY_DEFLATE, HASH_KEY_PLAIN, LEGACY_QUERY_KEY } from './link';
import { planParamText } from './planParam';
import { readableText } from './readable';

/** Which form a link is: `#s=`, `#j=`, `#p=`, `#plan=` (or `?plan=`), or the legacy `?config=`. */
export type LinkKind = 's' | 'j' | 'p' | 'plan' | 'config';

/** Hex digits kept from the hash: 48 bits, so two links sharing an id is vanishingly rare. */
export const LINK_ID_LENGTH = 12;

/** `decodeURIComponent`, but a stray `%` is kept rather than failing the whole text. */
const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replace(/(%[0-9A-Fa-f]{2})+/g, (m) => {
      try {
        return decodeURIComponent(m);
      } catch {
        return m;
      }
    });
  }
};

/** The text that holds the plan in `href`, and the link's form; null when it holds none. */
export function linkPayload(href: string): { kind: LinkKind; payload: string } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const readable = readableText(href);
  if (readable !== null) return { kind: 'p', payload: decode(readable) };
  const param = planParamText(href);
  if (param !== null) return { kind: 'plan', payload: decode(param) };
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  for (const key of [HASH_KEY_DEFLATE, HASH_KEY_PLAIN] as const) {
    const value = hash.get(key);
    if (value !== null) return { kind: key, payload: value };
  }
  const legacy = url.searchParams.get(LEGACY_QUERY_KEY);
  // A `+` a chat app left unescaped arrives as a space (decodeLegacyPayload does the same).
  if (legacy !== null) return { kind: 'config', payload: legacy.replace(/ /g, '+') };
  return null;
}

/** The id of a link's plan text: 12 hex digits of its SHA-256. Null without Web Crypto. */
export async function linkId(payload: string): Promise<string | null> {
  // Missing only outside a secure context (a plain-http page).
  const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)]
    .slice(0, LINK_ID_LENGTH / 2)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** What analytics records about a link itself: its id, its form and two lengths. */
export interface LinkRef {
  link_id: string;
  link_kind: LinkKind;
  /** The whole URL, in characters. */
  link_length: number;
  /** The text that holds the plan (after `#s=`, `#j=`, `#p=`, ...; percent-encoding undone). */
  payload_length: number;
}

/** What analytics records about a link: its id, form and lengths. Null when it holds no plan. */
export async function linkRef(href: string): Promise<LinkRef | null> {
  try {
    const found = linkPayload(href);
    if (!found) return null;
    const id = await linkId(found.payload);
    return id
      ? {
          link_id: id,
          link_kind: found.kind,
          link_length: href.length,
          payload_length: found.payload.length,
        }
      : null;
  } catch {
    return null;
  }
}

/** What analytics records about the plan in a link: lengths and a version, never content. */
export interface PlanLinkFacts {
  /** The plan's compact JSON (share/compact.ts) before compression, in characters. */
  plan_json_length: number;
  /** The plan format version the link carries (`data`, as read from it), else the plan's. */
  plan_version?: number;
  /** The plan's name, in characters. Never the name. */
  name_length: number;
}

/**
 * The plan a link holds, as analytics records it: how long its compact JSON is (so a link's
 * `payload_length / plan_json_length` is its compression ratio), the format version (from `data`,
 * the document the link carried, when it was read from one) and how long its name is. `json` is
 * the plan's compact form, when the caller has already made it.
 */
export function planLinkFacts(
  plan: Plan,
  data?: unknown,
  json: unknown[] = compact(plan),
): PlanLinkFacts {
  const version = detectVersion(data ?? json);
  return {
    plan_json_length: JSON.stringify(json).length,
    ...(version === null ? {} : { plan_version: version }),
    name_length: [...plan.name].length,
  };
}
