# Deploying Room Planner (Cloudflare Workers)

Hosting is one Cloudflare Worker with static assets (`wrangler.jsonc`, served at
`room-planner.andrechek.com`). `dist/` is served by the assets layer. The Worker code
(`worker/index.ts`) runs only for `/mcp` and `/mcp/*` (`assets.run_worker_first`): the MCP server
for AI assistants (docs/design/plan-format.md, section 7). Every page, asset and 404 is served
without invoking the Worker, so the Workers Free daily invocation limit (100,000) is spent only on
MCP requests. A rate-limit binding (`MCP_LIMIT`, 120 requests per minute per client IP) guards
`/mcp`; it needs no setup in the dashboard. Wrangler's custom build (`build.command` in
`wrangler.jsonc`) bundles the MCP plan viewer (`scripts/build-viewer.mjs`) before every `dev`,
`deploy` and `preview`, so the Workers Builds commands are unchanged. The old hostname `roomplanner.andrechek.com` is a Cloudflare redirect rule, not a Worker
(section 5). PostHog analytics go directly from the browser to PostHog US cloud; there is no proxy.

The `andrechek.com` zone lives in the maintainer's Cloudflare account.

## 1. How deploys work (Cloudflare Workers Builds)

Cloudflare builds from GitHub on push; there are no GitHub Actions deploy jobs and no GitHub
secrets. (`.github/workflows/ci.yml` only runs the tests on PRs.)

- **Production**: a push to `main` builds and deploys the Worker.
  Build command `pnpm build:ci`, deploy command `pnpm run deploy`
  (`wrangler deploy && node scripts/indexnow.mjs`). After the upload, `scripts/indexnow.mjs`
  submits the sitemap URLs whose `<lastmod>` is in the last 7 days to IndexNow
  (`api.indexnow.org`: Bing, Yandex, Seznam...). It only runs when `WORKERS_CI_BRANCH` is `main`,
  never fails the deploy, and logs one `indexnow:` line in the build log. Its key is the public
  file `public/<key>.txt` (the key is in the script); to rotate it, replace both.
  **Gotcha (only relevant if a second Worker is ever deployed from this repo):** Workers Builds
  sets `WRANGLER_CI_OVERRIDE_NAME` (and `WRANGLER_CI_MATCH_TAG`) for the connected Worker, and
  Wrangler applies them to _every_ deploy in the build, so a second `wrangler deploy -c other/...`
  silently uploads that code **as `room-planner`** and steals its custom domain. Clear both
  variables for the second deploy (`env -u WRANGLER_CI_OVERRIDE_NAME -u WRANGLER_CI_MATCH_TAG wrangler deploy -c ...`).
- **Previews**: pushes to other branches (and PRs) run `npx wrangler preview` as the
  non-production branch deploy command. The preview URL
  (`<alias>-room-planner.<subdomain>.workers.dev`) shows in the Cloudflare dashboard (Workers >
  room-planner > Deployments) and in the GitHub check. `preview_urls` is enabled in
  `wrangler.jsonc`. Previews are public; the Worker must have been deployed once first.

The connection is configured once in the dashboard (Workers > room-planner > Settings > Builds).
The account id is never committed.

### Optional: source maps for error tracking

`pnpm build:ci` runs `astro build` then `scripts/upload-sourcemaps.sh`, which injects and uploads
source maps to PostHog only when `POSTHOG_CLI_API_KEY` and `POSTHOG_CLI_PROJECT_ID` are set, and
is a no-op otherwise. To enable, add them in the Builds settings: `POSTHOG_CLI_API_KEY` as a build
secret (personal API key with error tracking write + organization read) and
`POSTHOG_CLI_PROJECT_ID` as a build variable. Maps are emitted as `hidden`
(`vite.build.sourcemap` in the Astro config) and `.assetsignore` (`*.map`) keeps them off the
public site.

## 2. Cutover to `room-planner.andrechek.com`

A Workers custom domain cannot be attached while a DNS record already exists for that hostname. The
main Worker owns `room-planner.andrechek.com` (Universal SSL covers it).

1. **New domain first**: merge to `main` and let the build deploy. The Worker attaches
   `room-planner.andrechek.com`. Verify it before touching the old name.
2. **Move the old hostname**: in the Cloudflare dashboard, remove the old `roomplanner.andrechek.com`
   custom domain from the `room-planner` Worker (Settings > Domains & Routes), delete any left-over
   DNS record for it, then create the redirect described in section 5.
3. **Verify** (see section 5), and that PostHog sees `environment: production` on the new host.
4. **Disable GitHub Pages** if it is still enabled:
   `gh api -X DELETE repos/EricAndrechek/Room-Planner/pages`.

Owner TODO: in Google Search Console add the new domain as a property and use **Settings > Change of
address** from the old property to the new one (the redirect answers every request with a `301` to
the same path, which is what Change of address requires). Update any external links you control.

### Rollback

- Bad release: `pnpm exec wrangler rollback` (or dashboard > Workers > room-planner > Deployments >
  rollback), or revert the commit and push.
- The old-hostname redirect misbehaves: disable or edit the Single Redirect rule in the Cloudflare
  dashboard; nothing in this repo is involved.

## 3. Local development

```sh
pnpm build
pnpm dev:worker         # serves dist/ and /mcp on http://localhost:8787
pnpm exec wrangler deploy --dry-run --outdir /tmp/out   # validate config and bundle, no upload
npx @modelcontextprotocol/inspector --cli http://localhost:8787/mcp --transport http --method tools/list
```

`e2e/mcp.spec.ts` runs its `/mcp` tests (a real call, CORS, 405/404 and a 429 burst) against the
`wrangler dev --local` server Playwright starts by default (over https, all browsers), in CI too. `MCP_SHOTS_DIR=<dir>` saves screenshots of the plan viewer.

### MCP Registry releases

`server.json` (repository root) is the MCP Registry entry and the one source of the MCP server's
identity: the Worker's `initialize` serverInfo and its server card read their name, version, title,
description, website and icons from it. It is published as `com.andrechek.room-planner/room-planner`
(since 1.1.0; until then `com.andrechek.room-planner/mcp`: directories name the one-click install
after the last segment, so it said "mcp"). Only the registry name changed; the endpoint stays
`https://room-planner.andrechek.com/mcp`. To retire an old name, log in as below (the same key
covers `com.andrechek.room-planner/*`) and run
`mcp-publisher status --status deprecated --all-versions --message "Renamed to com.andrechek.room-planner/room-planner" com.andrechek.room-planner/mcp`
(check `mcp-publisher status --help` for the pinned release's flags); `deleted` hides it entirely. To
release, bump `version` in `server.json` in a PR. After the merge,
`.github/workflows/mcp-registry.yml` validates it, skips a version the registry already has,
waits until `https://room-planner.andrechek.com/mcp/server-card` serves the new version
(Workers Builds deploys first) and until
`https://room-planner.andrechek.com/.well-known/mcp-registry-auth` serves exactly the committed
`public/.well-known/mcp-registry-auth`, then logs in over HTTP and publishes. Nothing is manual,
including the first publish. `workflow_dispatch` reruns it. On PRs the workflow validates
`server.json` and checks offline that the secret is the private half of the committed record
(`scripts/registry-key.mjs`, which prints neither; secrets are not given to forks' PRs, so there
it skips). `mcp-publisher` has no dry-run login, and the registry fetches the record from
production, so a PR cannot test the login itself. `mcp-publisher` is pinned to a release and its
SHA-256 is checked; to upgrade, change both from that release's `registry_<version>_checksums.txt`.

The login proves the domain: the registry fetches the record from `room-planner.andrechek.com`
(from Google Cloud, `Accept: text/plain`, no redirects followed) and grants exactly
`com.andrechek.room-planner/*`. No DNS record is involved. The record is a static asset
(`text/plain` by `public/_headers`), so serving it never invokes the Worker, and the service worker
neither precaches it (only html, js, css and images) nor answers `/.well-known/`.

The key exists: the public half is committed in `public/.well-known/mcp-registry-auth`, the
private half (Ed25519, hex) is the repository secret `MCP_REGISTRY_PRIVATE_KEY`, and the owner
keeps a copy in the gitignored `.env` at the repository root. Never commit or print it.

To rotate the key (the owner's step; OpenSSL 3 or later):

1. `openssl genpkey -algorithm Ed25519 -out key.pem`
2. Replace the record with the new public half:
   `echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)" > public/.well-known/mcp-registry-auth`
3. Store the new private half (hex) as the secret, and update the `.env` copy:
   `openssl pkey -in key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n' | gh secret set MCP_REGISTRY_PRIVATE_KEY -R EricAndrechek/Room-Planner`
   Then delete `key.pem`.
4. Open a PR with the new record. Its key check fails until the secret matches. Merge it. The
   next publish waits for production to serve the new record. Only a publish uses the key, so a
   rotation between releases changes nothing that is already published.

If the key is lost or the domain is unavailable, the fallback needs no secret: GitHub OIDC grants
`io.github.EricAndrechek/*` to this repository's workflows. Rename `server.json` to
`io.github.EricAndrechek/room-planner` (with the AI Catalog identifier and `/agents/`), add
`id-token: write` to the publish job, and log in with `./mcp-publisher login github-oidc`. That
is a new registry entry, not a rename of the existing one.

### REST API and static descriptions

`/api/*` is the REST API (`worker/api.ts`), run by the Worker (`run_worker_first` lists `/mcp`,
`/mcp/*` and `/api/*`) with the MCP endpoint's rate limit, CORS and analytics. `/openapi.json` and
`/plan.schema.json` are static files built by Astro from the Zod schema, so they never invoke the
Worker; `public/_headers` gives them CORS. The service worker never answers `/api/`.

### Discovery for agents

Every file below is built from one source, so URLs and versions can't drift. The origin comes from
`SITE_URL` in `astro.config.mjs`; the server's name and version come from `server.json`; the paths,
the Markdown twins, the API catalog and security.txt come from `scripts/discovery.mjs`.
`e2e/discovery.spec.ts` fetches all of them, parses them and checks they agree with each other. It
runs fully, header checks included, against the `wrangler dev --local` server Playwright starts.
Never run full suites against production or a preview: Workers Free allows 100k requests a day for
the whole account and `/`, the pages, `/mcp*`, `/api/*` and `/.well-known/search` all count.
Production gets only `.github/workflows/prod-smoke.yml` (daily, under 20 requests).

| URL                                                                                                                            | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Source of truth                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/robots.txt`                                                                                                                  | Allows every crawler, AI crawlers included, with `Content-Signal: search=yes, ai-input=yes, ai-train=yes` (Cloudflare's content signals) and the sitemap. Change the signals there if the owner's stance changes.                                                                                                                                                                                                                                                                                                                                                                | `src/pages/robots.txt.ts`                                                                                                                                                                                    |
| `/sitemap-index.xml`, `/sitemap-0.xml`                                                                                         | Every public page, with lastmod taken from git.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `@astrojs/sitemap`, `scripts/lastmod.mjs`                                                                                                                                                                    |
| `/llms.txt`                                                                                                                    | Follows llmstxt.org: the summary, "Use Room Planner from an agent" (MCP, REST, schema, plan links, catalogs), the pages and the guides, each linked to its Markdown twin.                                                                                                                                                                                                                                                                                                                                                                                                        | `src/pages/llms.txt.ts`                                                                                                                                                                                      |
| `/llms-full.txt`                                                                                                               | The FAQ, help, AI assistants, privacy and guides pages, converted to Markdown, in one file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `scripts/llms-full.mjs`                                                                                                                                                                                      |
| `/index.md`, `/faq.md`, `/help.md`, `/agents.md`, `/privacy.md`, `/support.md`, `/terms.md`, `/guides.md`, `/guides/<slug>.md` | The Markdown twin of each page, made by the same converter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `scripts/llms-full.mjs`, `MARKDOWN_PAGES`                                                                                                                                                                    |
| `/openapi.json`                                                                                                                | The REST API, as OpenAPI 3.1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `src/lib/openapi.ts`, from the Zod schema and `server.json`                                                                                                                                                  |
| `/plan.schema.json`                                                                                                            | The plan format, as JSON Schema 2020-12.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `src/lib/planSchema.ts`                                                                                                                                                                                      |
| `/.well-known/api-catalog`                                                                                                     | RFC 9727 linkset: the REST API and the MCP endpoint, each with a service-desc, service-doc, terms and privacy link.                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `scripts/discovery.mjs`                                                                                                                                                                                      |
| `/.well-known/ai-catalog.json`, `/.well-known/ard.json`                                                                        | One document at both paths: an AI Catalog (v0.9) whose entries are ARD (v0.91) entries, for the MCP server card, the OpenAPI and the Agent Skill, each with a `urn:air:` identifier, a display name and representative queries, and the skill's digest. `ai-catalog.json` is the AI Catalog's well-known path (MCP server-card discovery uses it); `ard.json` is ARD's.                                                                                                                                                                                                          | `scripts/discovery.mjs` (`aiCatalog`)                                                                                                                                                                        |
| `/mcp/server-card`, `/.well-known/mcp/server-card.json`                                                                        | The MCP Server Card (SEP-2127, Final; schema in modelcontextprotocol/ext-server-card). `<endpoint>/server-card` is the location the spec reserves and the one the catalogs point at; the Worker serves it, naming the origin it is asked on. The static copy under `/.well-known/mcp/` (canonical origin) is for scanners that look there: the spec allows any URI but recommends against `.well-known`, and defines no `server-cards.json` collection, so none exists. The card has no auth field; its remote lists no headers, which is how it says no credentials are needed. | `scripts/discovery.mjs` (`serverCard`), `server.json`                                                                                                                                                        |
| `/.well-known/mcp.json`                                                                                                        | The same server card plus the fields of the SEP-1649 drafts whose path this was (`serverInfo`, the endpoint as `url` and `transport`, `authentication: {required: false}`), because MCP directory crawlers and agent-readiness scanners (isitagentready.com accepts it with a flat `name` or `serverInfo.name`) still ask for it. A static asset, so a probe never runs the Worker.                                                                                                                                                                                              | `scripts/discovery.mjs` (`mcpWellKnown`, built on `serverCard`)                                                                                                                                              |
| `/.well-known/agents.json`                                                                                                     | Wildcard's agents.json 0.1.0 (github.com/wild-card-ai/agents-json, a layer over OpenAPI): the REST API's three flows (a plan to an edit link, reading and checking the plan in a link, checking a plan), each one operation of `/openapi.json`, with its parameters, request body, example and response schema; schemas are `$ref`s into `/openapi.json`. Descriptive only. Built by Astro, so a static asset.                                                                                                                                                                   | `src/lib/agentsJson.ts` (from `openApiSpec`), `src/pages/.well-known/agents.json.ts`                                                                                                                         |
| `/.well-known/security.txt`                                                                                                    | RFC 9116: contacts are GitHub private advisories and issues; it expires a year after each build.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `scripts/discovery.mjs`                                                                                                                                                                                      |
| `/.well-known/mcp-registry-auth`                                                                                               | The MCP Registry domain proof (see above).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `public/.well-known/`                                                                                                                                                                                        |
| `/.well-known/agent-skills/index.json`, `/.well-known/agent-skills/room-planner/SKILL.md`                                      | Agent Skills discovery (Cloudflare's RFC v0.2.0): the `room-planner` skill, a SKILL.md (agentskills.io format) teaching an agent to make a plan for the user four ways (MCP tools, REST API, `#s=` code, readable `#p=`), with the plan format and two examples. The index carries the SHA-256 of the built SKILL.md, so it changes whenever the text does.                                                                                                                                                                                                                      | `src/pages/.well-known/agent-skills/room-planner/SKILL.md.ts` (text from `src/lib/agentGuide.ts`, shared with llms.txt, and `worker/descriptions.ts`), `scripts/discovery.mjs` (`SKILL`, `agentSkillsIndex`) |
| `/.well-known/poppy.json`                                                                                                      | Personal Agent Protocol 1.0 discovery: the site, browsed as a signed-out visitor, and the two APIs. No `auth`: there is no OAuth issuer, which the protocol reads from `/.well-known/oauth-protected-resource` being a 404.                                                                                                                                                                                                                                                                                                                                                      | `scripts/discovery.mjs` (`poppy`)                                                                                                                                                                            |
| `/.well-known/search`, `/search-index.json`                                                                                    | Search for Agents: `GET ?q=` (or `QUERY` with a text or JSON body) returns the best sections of the pages in Markdown (`# Search results for: "..."`, `Accept-Query`). The only discovery URL that runs the Worker: a BM25 pass over the sections of the Markdown twins, indexed at build time into `/search-index.json` and read through the assets binding once per isolate, with the MCP endpoint's rate limit.                                                                                                                                                               | `scripts/search.mjs`, `worker/search.ts`                                                                                                                                                                     |

There is deliberately no `ai-plugin.json`: OpenAI's plugin manifest is retired, and Custom GPT
Actions import `/openapi.json` directly.

No authentication: the MCP server and REST API are open; there is intentionally no OAuth
metadata. So there is no `/.well-known/oauth-protected-resource`, `oauth-authorization-server`,
`openid-configuration` or `/auth.md`, and each is a 404 (`e2e/discovery.spec.ts` checks): publishing
any of them would tell MCP clients that sign-in is required. Also not published, as they don't
apply: Web Bot Auth (the site signs no outbound requests), an A2A Agent Card (there is no agent,
only tools) and the commerce protocols (x402, MPP, UCP, ACP, AP2: nothing is sold).

**Pointers.**

- `/` and `/agents/` carry `<link rel="service-desc">` (the OpenAPI), `api-catalog`,
  `service-doc`, `describedby` (llms.txt), `ard` and `ai-catalog` in their HTML, and send the same
  as `Link` headers. `robots.txt` names the AI catalog with ARD's `Agentmap:` line.
- Every page carries the Search for Agents `<meta name="agent:instructions|endpoint|method|documentation">`,
  and every Markdown twin starts with the same as an `agent:` block of YAML front matter.
- Every page with a twin carries `<link rel="alternate" type="text/markdown">`, and the Markdown
  router sends the same as a `Link` header.
- `/agents/` describes the MCP server and the REST API as schema.org `WebAPI` nodes.

**Headers.** `public/_headers` sets CORS `*` and content types on the discovery files, and
`scripts/llms-full.mjs` appends rules for the files it writes (`text/markdown` for the twins,
`application/linkset+json`, `text/plain`). All of these are static assets, so they never invoke
the Worker. The PWA neither precaches them nor answers them: it precaches only `/`, `/help/`, js,
css, images and fonts, keeps the other pages (HTML only) as they are visited, and falls back to the
shell for `/` alone.

**The Markdown router.**

- Pages go through `@wave-rf/cloudflare-md-router` (pinned) in `worker/index.ts`:
  - `Accept: text/markdown` and known LLM crawlers (GPTBot, ClaudeBot, PerplexityBot and others)
    get the twin;
  - everyone else, Googlebot and Bingbot included, gets the HTML with a `Link` to the twin;
  - the Markdown answers carry `Vary: Accept`. `worker/index.ts` removes it from the HTML, because
    the Cache API honours Vary: a page the service worker precached with `Accept: */*` would never
    match a navigation, and the installed app would fail offline.
- `worker/index.ts` appends the API `Link`s on `/` and `/agents/` to the router's, rather than
  replacing them.
- `run_worker_first` lists only the page routes (`/`, `/help/`, `/faq/`, `/agents/`, `/privacy/`,
  `/support/`, `/terms/`, `/guides/*` but not `!/guides/*.md`), plus `/mcp`, `/mcp/*`,
  `/api/*` and `/.well-known/search`. Assets (scripts, styles, images, `.md`, `.txt`, `.json`, the
  rest of `/.well-known/`) stay off the Worker: a Worker invocation costs CPU and counts against Workers Free's 100,000 requests
  a day, while assets are free.
- When you add a page, add its route there and to `MARKDOWN_PAGES`. Wrangler rejects a route
  that another one already covers (for example `/guides/` next to `/guides/*`), and only at
  deploy time. CI runs `wrangler deploy --dry-run`, which makes the same check.

### DNS-AID (owner decision)

DNS for AI Discovery (`draft-mozleywilliams-dawn-dnsaid-00`, November 2026, an individual draft;
its parameters are in `draft-blwm-dawn-common-discovery-parameters-00` and
`draft-mk-dnsop-svcb-well-known-01`) lets an agent find the MCP server and the catalog from DNS
alone. **None of these records exist; creating them is the owner's call.** They are free, change
nothing for visitors, and the `andrechek.com` zone is already DNSSEC-signed (validating resolvers
return AD), as the draft wants. The costs: four records to keep in step with the site, for a draft
few clients read yet.

| Type | Name (in the `andrechek.com` zone) | Value                                                                                                                                    | TTL  |
| ---- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| SVCB | `_index._agents.room-planner`      | priority `1`, target `room-planner.andrechek.com.`, params `alpn="h2,h3" port=443`                                                       | 3600 |
| TXT  | `_index._agents.room-planner`      | `"txtvers=1" "alpn=h2,h3" "well-known=ard.json"`                                                                                         | 3600 |
| SVCB | `_mcp._agents.room-planner`        | priority `1`, target `room-planner.andrechek.com.`, params `alpn="h2,h3" port=443`                                                       | 3600 |
| TXT  | `_mcp._agents.room-planner`        | `"txtvers=1" "alpn=h2,h3" "proto=mcp" "proto-ver=2026-07-28" "path=/mcp" "desc-ref=urn:air:room-planner.andrechek.com:room-planner:mcp"` | 3600 |

In zone-file form:

```dns
_index._agents.room-planner.andrechek.com. 3600 IN SVCB 1 room-planner.andrechek.com. alpn="h2,h3" port=443
_index._agents.room-planner.andrechek.com. 3600 IN TXT "txtvers=1" "alpn=h2,h3" "well-known=ard.json"
_mcp._agents.room-planner.andrechek.com. 3600 IN SVCB 1 room-planner.andrechek.com. alpn="h2,h3" port=443
_mcp._agents.room-planner.andrechek.com. 3600 IN TXT "txtvers=1" "alpn=h2,h3" "proto=mcp" "proto-ver=2026-07-28" "path=/mcp" "desc-ref=urn:air:room-planner.andrechek.com:room-planner:mcp"
```

- `_index._agents` is the organization index: it points at the host, and `well-known=ard.json`
  says where the list of resources is (`/.well-known/ard.json`, the AI catalog).
  `_mcp._agents` is the MCP server: `proto=mcp`, `path=/mcp`, and `desc-ref` names its catalog
  entry. These are the names isitagentready.com queries.
- The agent parameters (`proto`, `proto-ver`, `path`, `well-known`, `desc-ref`) have no IANA
  SvcParamKey numbers yet, and implementations use different private-use numbers for them
  (the draft says so), so they go in the TXT record at the same name, which is the draft's
  interoperability fallback with the same key names; the SVCB records carry only the registered
  `alpn` and `port`. When the keys are assigned, move them into the SVCB records and drop the
  TXT ones.
- `proto-ver` follows `MODERN_PROTOCOL_VERSION` in `scripts/discovery.mjs`; update it with the
  server card when the server moves to a new MCP revision (or leave it out: the draft calls it a
  hint).
- In the Cloudflare dashboard (andrechek.com > DNS > Records): an SVCB record takes Name
  `_mcp._agents.room-planner`, Priority `1`, Target `room-planner.andrechek.com.` and Value
  `alpn="h2,h3" port="443"`; a TXT record takes each quoted string as written above. Neither can be
  proxied.
- To check after adding them: `dig +dnssec SVCB _mcp._agents.room-planner.andrechek.com` and the
  same for `TXT` and `_index._agents`, then rescan with isitagentready.com (`dnsAid`).
- Optional, for ARD's DNS discovery as isitagentready.com reads it (not part of DNS-AID):
  `_catalog._agents.room-planner.andrechek.com. 3600 IN TXT "url=https://room-planner.andrechek.com/.well-known/ai-catalog.json"`.

### Assistant directories

`/privacy/`, `/support/` and `/terms/` are the URLs the Claude and ChatGPT directories ask for;
`docs/DIRECTORY-LISTINGS.md` has the listing copy and each directory's checklist. ChatGPT's
domain verification is a token from its dashboard served as plain text at
`/.well-known/openai-apps-challenge`: add it as `public/.well-known/openai-apps-challenge` with a
`Content-Type: text/plain` rule in `public/_headers` (as for `mcp-registry-auth`).

### MCP analytics

The Worker sends MCP usage events to PostHog (`worker/analytics.ts`, project key in the code). It
needs no setup.

`_headers` (from `public/`, copied into `dist/`) applies in `wrangler dev`.

## 4. App requirements

`src/components/PostHog.astro` initialises PostHog with `api_host: "https://us.i.posthog.com"`; the CSP must allow `https://*.posthog.com`.
It also sets a 2-hour session idle timeout (`session_idle_timeout_seconds: 7200`; the SDK accepts
60 to 36,000), and its `before_send` adds the page's own properties to each event: `display_mode`
and `in_app` on every page, and on the planner its screen state (`src/hooks/useScreenState.ts`).
They live in the page's memory (`window.rpPageProps`), never in PostHog's storage, so they cannot
reach another page or one that Back restores. The inline script's CSP hash is computed at build
(`scripts/csp-hashes.mjs`).
The CSP lives in `public/_headers` (rationale in the comment there).

### Service worker updates

A new build installs in the background and waits. Taking over always reloads the page (the
server only has the new build's files, so old code under the new worker could not load its lazy
parts). `src/lib/pwa.ts` describes when, with a one-minute guard against loops:

- at the next start, before the planner mounts (`src/lib/swStart.ts`), so installed apps don't
  stay on old builds;
- without asking as soon as that loses nothing: when the tab goes to the background, or in a
  visible tab after 5 s with no press, key, wheel or pointer move (at once right after loading).
  "Loses nothing": no undo or redo step, the plan saved, storage working (the planner's signal),
  no dialog open, no text field focused, no press or drag under way;
- only when there is something to lose (undo history), "Update available" offers Reload.
  Everything autosaves either way.

Leaving the page (a reload, a link) never applies it: the next page was already fetched through
the old worker. `app_update_applied` says which (`at`: `start`, `load`, `idle`, `hidden`,
`toast`). Taking over reloads every open tab of the planner that saw the update (workbox-window
does that), so a second planner tab with undo history loses it when the first applies an update.

The page checks for a new `sw.js` each time the tab becomes visible and every 15 minutes; browsers
also check on every navigation. `sw.js` is a static asset (not in `run_worker_first`), so a check
never runs the Worker, and an unchanged one is a 304. A deploy that changes nothing in `/` and
`/help/` but the commit they name (`appVersion`, for analytics) leaves `sw.js` unchanged
(`pwa-options.mjs`, `pageEntries`), so installed copies download nothing.

### WebMCP

Nothing to deploy: the tools (`src/webmcp/`) load only in a browser with `document.modelContext`
(Chrome with `chrome://flags/#enable-webmcp-testing`). To offer them to every Chrome user during
the origin trial (Chrome 149 to 156), the owner registers `room-planner.andrechek.com` at
<https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241> and adds the
token as an `Origin-Trial` header for `/*` in `public/_headers`. Without a token only people who
turned the flag on see the tools.

## 5. The old hostname (`roomplanner.andrechek.com`)

`roomplanner.andrechek.com` is a Cloudflare **Single Redirect rule** on the `andrechek.com` zone,
managed in the Cloudflare dashboard/API, not in this repo:

- Match: hostname equals `roomplanner.andrechek.com`.
- Action: dynamic redirect, status `301`, target
  `concat("https://room-planner.andrechek.com", http.request.uri.path)` with **Preserve query
  string** on.
- The rule only fires for proxied hostnames, so the zone needs a proxied placeholder DNS record:
  `AAAA roomplanner 100::` (proxied, orange cloud).

Projects saved in the browser on the old origin are **not migrated** (owner's decision; `localStorage`
is per-origin). `#s=` share links survive because browsers keep the URL fragment across redirects.

Verify:

```sh
curl -sI https://roomplanner.andrechek.com/help/?x=1    # 301, location: https://room-planner.andrechek.com/help/?x=1
```
