# Progress

Updated at the end of every phase. Phases are defined in `docs/BUILD_SPEC.md`, section 14.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository and tooling | Done (2026-11-28) |
| 1 | Model layer (`@kit/llm`) | Done (2026-11-28), live smoke test waiting for keys |
| 2 | Walking skeleton with product 1 (statement reconciler) | Done (2026-11-28) |
| 3 | Replay tests | Done (2026-11-28), live run waiting for keys |
| 4 | Dynamic UI | Done (2026-11-28) |
| 5 | Accounts, isolation, metering | Done (2026-11-28) |
| 6 | Product 2 (quote comparison), then consolidate | Done (2026-11-28) |
| 7 | Email intake and product 3 (email-to-order desk) | Done (2026-11-28) |
| 8 | Payments | Done (2026-11-28), real test-mode runs waiting for keys and go-ahead |
| 9 | Ready to deploy | Not started |

## Phase 8: Payments (done; real test-mode runs pending keys and go-ahead)

What exists:

- `services/billing-hub`: the only Worker with payment keys. Its own D1 (`checkouts`,
  `subscriptions`, `provider_plans`, `events`), a product registry generated from every
  `product.config.ts` (`pnpm --filter billing-hub registry`; a repo check fails when stale),
  adapters for `paystack` and `stripe` (fetch-based) and `fake` (stand-in checkout page and
  emitted events, no keys). Public routes: `POST /webhooks/paystack`, `POST /webhooks/stripe`
  (signature verified on the raw body before parsing; each provider event ID applied once).
  Events are routed by checkout reference or subscription, translated to the kit's
  `BillingEvent`, signed with that product's own secret and POSTed to
  `https://<product domain>/api/billing/events`; failures retry with backoff (1, 5, 30, 120,
  720 minutes, cron every 5 minutes) and then show as undelivered; unknown products or orgs
  are parked. Internal API as a named entrypoint `BillingApi` (`createCheckout`,
  `confirmCheckout`, `getManageLink`, `getState`) that takes the calling product from the
  service binding's `props`. `/fake/*` exists only with `FAKE_PROVIDER=true`; `/admin/*`
  only while `HUB_ADMIN_TOKEN` is set.
- `@kit/billing` (pure): `BillingEvent` schema, hub↔product signatures (HMAC-SHA256 over
  timestamp and body, five-minute window), the plan state machine (`trialing`, `active`,
  `past_due`, `read_only`, `manual`) with lazy time transitions, idempotent `applyEvent`,
  entitlements, banners and notices, and the `HubClient` contract.
- `@kit/server`: `org_plan`, `payments`, `billing_events`; trial on first use; one
  entitlement check before new runs (upload and email), reference imports and invitations
  (with seat limits); plan limits replace quotas (the stricter of plan and operator quota
  wins); `GET /api/billing`, `POST /api/billing/checkout`, `GET /api/billing/return`
  (access only after the hub confirms with the provider), `POST /api/billing/manage`,
  `POST /api/billing/events`; email notices (trial ending, payment failed, plan changed,
  read-only), each sent once per state; a daily cron (`scheduled`) saving transitions,
  sending trial notices and reconciling drift with the provider; `POST /api/admin/plan` for
  manual plans while `ADMIN_TOKEN` is set.
- `@kit/ui`: Billing page for owners (added to the nav automatically), banners (trial
  ending, past due, ending, read-only), read-only hides "New run", pricing and trial length
  on the public home page; prices format with each currency's own decimals.
- `tools/admin`: `plan:set`, `plan:get`, `billing:sync` (refuses live without
  `--confirm-live`), `events:undelivered`, `events:retry`, `fake:event`.
- Placeholder plans in all three products; products bind `BILLING` with
  `props.product = <slug>` and run the daily cron; `pnpm new-product` adds billing by
  default and regenerates the hub registry.
- Repo checks: payment key names, key values, payment SDK imports and dependencies, and
  provider API hosts fail the build anywhere outside `services/billing-hub`; a product's
  `BILLING` binding must name its own slug.

Verified:

- Product lifecycle with a stand-in hub (Workers runtime, real sessions): sign up → trial →
  checkout (returning before paying grants nothing) → pay → `active`; renewal extends the
  period (duplicate delivery applied once); failed payment → `past_due` with banner and
  email → `read_only` after the grace period; read-only can view, approve and export but not
  start runs, import or invite (402); paying again restores access; cancellation keeps access
  until the period ends; trial ends read-only with one notice three days before; daily
  reconciliation corrects drift; manual plan only with the admin token.
- Hub (Workers runtime, real D1): Stripe and Paystack sample webhooks: valid signature
  accepted, bad or stale rejected, duplicate applied once, unknown product parked and listed;
  Paystack subscription linked through the customer after the first charge; two products
  each receive only their own events, signed with their own secrets; retries end in
  undelivered; fake provider checkout → pay → confirm → renewal → failed payment →
  cancellation; another product cannot confirm a checkout.
- Products: hub events with a bad signature, a stale timestamp or another product's slug are
  rejected.
- Locally, three Workers under the Vite plugin (hub plus products 1 and 2): each product's
  checkout went through its service binding (identity from `props`), the fake payment
  delivered signed events over HTTP to the right product only, and a renewal sent with
  `pnpm admin fake:event` reached product 1 alone and extended its period.

Deferred (needs the user's keys and go-ahead):

- One real test-mode subscription per provider, from checkout to renewal event. Paystack's
  docs site refused automated reads, so its response fields and webhook signature scheme
  are implemented from its official SDK and common usage and must be confirmed in that run.
- `billing:sync --env test` against real test-mode accounts, webhook URLs in the Paystack
  and Stripe dashboards, hub secrets.

## Phase 7: Email intake and product 3 (done)

What exists:

- `email()` handler in `@kit/server` (`createProductWorker` returns `email`; every product
  exports it). It resolves the org from the recipient's local part (`intake_addresses`, the
  only pre-org lookup besides sessions), rejects mail to other domains when
  `EMAIL_INTAKE_DOMAIN` is set, requires `dmarc=pass` in the first `Authentication-Results`
  header (Cloudflare's own) unless `EMAIL_REQUIRE_DMARC=false` (local only), checks the
  sender's From address against the org's allowlist (addresses or `@domain`), applies the
  upload rate limit, the quota and the reference-data check, bounds size before parsing with
  postal-mime 4.2.1, stores the raw message in R2 and creates a run with channel `email`: the
  body (with From, To, Date and Subject on top) as a text document and each supported
  attachment as a document. Unsupported or excess attachments raise an `attachments_skipped`
  run flag. Every rejection calls `setReject` and is audited (in the org, or under `_system`
  for unknown addresses); logs carry IDs and reasons only.
- Upload and email share one run-start path (`startRun`). Owners manage the intake address
  and sender allowlist in Settings (`GET/PUT /api/intake`, `POST /api/intake/rotate`); the
  runs list shows email runs with sender and subject.
- `ctx.match({ purpose, query, candidates })` (`@kit/pipeline`): code retrieves candidates,
  the model picks one or abstains, code rejects ids it did not offer. Results: `matched`,
  `low_confidence`, `abstained`, `no_candidates` (no model call). `ctx.run` tells checks the
  channel and the verified sender.
- Pack hooks: `learn` (run approval → rows upserted by key into a new version of a reference
  set, audited as `reference.learned`) and `result.revise` (after an edit, recompute derived
  fields with reference access). `intake.email` names the input kinds for body and
  attachments. Exports can drop review columns (`reviewColumns: false`) and follow the org's
  interface overrides for column order, visibility and headers.
- `products/email-order-desk` (section 15.3), scaffolded with `pnpm new-product`: catalog,
  customers and customer part-number reference sets; customer resolved from account number,
  sender address or printed name; SKU from the customer's alias, then our own SKU, then a
  model-assisted description match (always flagged the first time); units and pack sizes
  converted in code (each ↔ boxes, cartons, packs, rolls and metres, dozens, printed pack
  sizes) with `unit_missing`, `unit_ambiguous`, `pack_size_conflict` and `quantity_unclear`
  as blocks; `unknown_part_number` and `sku_not_in_catalog` block; `low_confidence_match`,
  `match_by_description`, `possible_duplicate`, `date_ambiguous`, `customer_unknown` for
  review. Approving a corrected or confirmed match learns the alias. Draft-order CSV in the
  org's own column layout. `scripts/send-test-email.ts` posts a sample order to a local
  dev server.
- Scorer fixes found while building it: an empty value with no flag now counts as
  `missed_unflagged` (it was an "abstention" that never failed a case), and an expected empty
  summary value that comes back empty is correct.

Verified:

- Wrangler's local email endpoint (`POST /cdn-cgi/local/email`) under the Vite dev server:
  a sample order (body plus PDF) returned "Worker successfully processed email" and created an
  email run with both documents, processed to review with the right customer and three lines.
  A sender not on the allowlist and an unknown address came back as rejections with their
  reasons, and were audited.
- Workers-runtime tests: email to run with body and attachment; unknown sender and unknown
  address rejected and audited; DMARC required and a forged second header ignored; a
  corrected SKU learns the alias and the same part number matches by alias with no flag in
  the next run; a SKU not in the catalog blocks approval; the draft-order CSV follows the
  org's relabelled and reordered columns.
- Replay set: 30 synthetic orders (23 familiar, 7 `unfamiliar`: new customers, own part
  numbers, prose without part numbers, odd spreadsheets, trade abbreviations, pieces and
  metres). 0 wrong-unflagged and 0 missed-unflagged items, units or quantities; 2.3%
  abstention (every abstention is a blocked unit, pack-size or quantity problem).
  Products 1 and 2 still pass with the stricter scorer.

Product-specific lines (non-blank): pack code 834, UI manifest 74, custom UI 5, scorer 44,
synthetic orders and scripts 1,060, tests 439.

Time (this session's file and commit times): Phase 7 took about 23 minutes: about 7 for the
kit (email handler, intake settings, `ctx.match`, `ctx.run`, `learn`, `revise`), about 13 for
product 3 from `pnpm new-product` to 30 passing cases and the Worker tests, and 3 for local
endpoint checks and fixes. Phase 2 (product 1 plus the first pipeline and server code) took
26 minutes; Phase 6 (product 2, consolidation and the scaffolder) took 26.

Deferred:

- Real Email Routing setup (subdomain such as `in.<domain>`, a literal route per intake
  address or a rule pointing at the Worker, since catch-all is apex-only) needs the user's
  Cloudflare account and go-ahead.
- A catalog picker for the SKU cell (reviewers type the SKU; `revise` validates it).
- A line the model leaves out entirely is not caught unless the order prints a line count.

## Phase 6: Product 2, then consolidate (done)

What exists:

- `products/quote-comparison` (section 15.2): a quote request plus supplier quotes (PDF, scan,
  XLSX, CSV or pasted text) and the org's unit and currency-rate tables in; a comparison grid
  out. Each cell (line × quantity tier × supplier) holds the quoted price as printed, the unit
  price per request unit and the landed unit cost in the base currency, all computed in code
  with `PreciseMoney` (integer micro-units, half-even rounding). Pack sizes ("box of 100",
  "pack of 50"), dozens via the units table, quantity breaks, freight and lead times are parsed
  in code. Flags: currency missing, rate missing, freight missing, vague lead time, quote
  expired, low-confidence description match, line or tier not quoted, pack size missing,
  ambiguous or mismatched units, ambiguous parses, and missing or unverified sources.
- `compare` panel (rows × columns grid with best value highlighted) and an XLSX export whose
  first sheet pivots the same grid (one block per line) with a details sheet behind it.
- Kit additions used by product 2: `PreciseMoney` and `PreciseMoneySchema`, `parseUnit`,
  `normalizeUnit`, `parseQuantityList`, `parseLeadTime`, XLSX pivot export, export columns
  derived from the review table, `recordSyntheticCases` (scripted answers recorded through the
  real model-call path), `createTestClient` and `kitWorkerTestConfig`.
- Consolidation: shared money schemas moved into `@kit/core`; each product's synthetic
  document generator moved from `@kit/testing` into the product's own `scripts/` (only the
  painting and formatting helpers stay shared); duplicated worker-test setup replaced by
  `kitWorkerTestConfig`; unused kit exports deleted (`sourcedFrom`, `negateMoney`,
  `MICROS_PER_UNIT`, `textAnswer`, `textOf`, `checkSettings`, `loadReference`); `@provisional`
  removed from `definePack`, `defineProductConfig`, `defineScorer`, `recordSyntheticCases`,
  `createProductWorker` and `kitWorkerTestConfig`.
- `tools/new-product`: `pnpm new-product <slug> --domain <domain> [--name]` copies a template
  (config, wrangler with the production custom domain, a one-input pack with one reference
  set, a check, a UI manifest, a CSV export, scorer, fixture script, replay test and an
  upload-to-export Worker test), installs and records the sample case. CI job `scaffold`
  repeats the check on every push.
- `docs/new-product.md`: brief → design table → scaffold → pack → replay cases → tests → run
  locally → done checklist, written for a fresh Claude Code session.

Verified:

- Product 2 replay set: 12 synthetic cases (clean, familiar, unfamiliar layouts, a scanned
  quote, descriptions-only matching, dozens and GBP, EUR and USD with conversion, a fabricated
  price from the model). Passes the default rule: 861 correct values, 3 wrong but flagged (the
  fabricated price), 0 wrong-unflagged, 0 missed-unflagged.
- Product 1 still passes: 15 cases, 111 correct, 0 wrong-unflagged, 0 missed-unflagged.
- Upload-to-workbook Worker test for product 2 (three suppliers, three formats).
- `pnpm new-product demo-product --domain demo.example` then `typecheck`, `test` (replay case
  plus sign-up-free upload → run → approve → CSV export in the Workers runtime), `build` and
  `dev` (health, public info and the SPA page served) all pass with no edits. The demo folder
  was deleted afterwards.

Product-specific lines (non-blank):

| | statement-reconciler | quote-comparison |
| --- | --- | --- |
| Pack code (schemas, definition, prompts, checks, pack, product config) | 849 | 673 |
| UI manifest (`ui.ts`) | 80 | 84 |
| Custom UI (components, client, styles) | 52 | 5 |
| Scorer | 72 | 62 |
| Synthetic document generator and fixture script | 893 | 720 |
| Tests | 832 | 144 |
| Scaffolded boilerplate (worker, Vite, Vitest, wrangler, tsconfigs, HTML) | 135 | 131 |

Product 1's tests include the Phase 4 and 5 kit tests that run through it (accounts,
isolation, roles, overrides, browser test).

Deferred:

- Live replay run for both products (needs model keys and the user's go-ahead).

## Phase 5: Accounts, isolation, metering (done)

What exists:

- Better Auth (email and password, organisations, invitations by email, owner / reviewer /
  viewer roles, password reset) mounted at `/api/auth/*`, with tables generated by its CLI
  and migrated with the kit schema. Sessions start in the user's first organisation.
- Every `/api` route resolves session → organisation → role on the server; the org-scoped
  data layer does the rest. Sign-in, uploads, edits, approvals, exports, reference imports,
  settings and override changes go to the audit log (`GET /api/audit` for owners).
- Per-org settings (`GET/PATCH /api/settings`: currency, locale, time zone, date order),
  per-org UI overrides (`GET/PUT /api/ui-overrides`: hide/reorder columns, relabel fields,
  grouping, accent colour), monthly run/page quotas with an 80% banner and a 100% block,
  upload rate limits, auth rate limits.
- `Mailer` interface with a Cloudflare Email Service sender (`send_email` binding), a
  console sender for development and a memory sender for tests.
- Public pages from `product.config.ts` (`marketing.pitch` and `benefits`) and the
  manifest's branding: home, sign-up (open or invite-only), sign-in, accept invitation,
  forgot/reset password, terms and privacy placeholders. Settings page with organisation
  settings, members and invitations, interface overrides and recent activity. Usage page
  with a period picker.

Verified (Workers runtime, real sessions on local D1):

- Two organisations cannot see each other's runs, items, documents, prepared text,
  reference rows, exports, usage or audit entries through any route; R2 keys are prefixed
  and cross-org reads return nothing.
- Viewers can read but not start runs, import, approve or see usage; reviewers cannot use
  owner pages or invite; owners can, with validated settings.
- An override that hides a column and relabels a field changes `GET /api/app` for that
  org only; invalid overrides are rejected on save and ignored when stored.
- `/api/usage` runs, pages, calls, tokens and cost match `llm_calls` for the period.
- Quota block at the limit and the upload rate limiter.
- Browser test now starts at the public home page and signs up through the UI.

## Phase 4: Dynamic UI (done)

What exists:

- `@kit/core`: `defineUi()` manifest (branding, nav with roles, intake/runs/review/reference
  views, six panel types, field hints), `describeFields()` (widget formats from schemas) and
  path validation inside `definePack()`. Exports can derive their columns from the review
  table.
- `@kit/server`: `GET /api/app` serves the resolved manifest (nav filtered by role), field
  metadata and kind labels; `GET /api/reference-rows/:id` for reference source chips.
- `@kit/ui`: `mountProductApp({ components })` with views (runs queue, intake, review,
  reference browser with search/import/version history, usage, settings), panels (summary,
  form, table with grouping, compare grid with best-value highlight, flags, custom), field
  widgets for text, number, money, quantity, date, enum, boolean and long text (display and
  edit), source chips styled by verification status, and a source viewer for PDFs (page
  navigation, zoom, quote highlight in the text layer), spreadsheets (row highlight), images,
  email text (passage highlight) and reference rows. Keyboard-first review with a help
  overlay, optimistic edits, flagged items first, loading/empty/processing/failed/permission
  states, active review time, branding through CSS variables.
- `products/statement-reconciler`: `ui.ts` manifest and a custom `ledger-drilldown` panel;
  the plain Phase 2 page is gone.

Verified:

- 27 component tests cover every panel type and field widget, source chip states, PDF quote
  mapping and the spreadsheet viewer's row highlight.
- Product test: adding a field to the item schema plus one manifest line shows it in the
  review table and the CSV export; a manifest naming a missing field fails `definePack` with
  the path in the message.
- Browser test (Playwright against `vite dev`): import ledger → upload statement → the PDF
  opens with the quote highlighted → keyboard-only review (help, move, edit, approve, approve
  run, export) → CSV contains the edit. Spreadsheet sources were checked by hand in the
  browser (row highlighted).

## Phase 3: Replay tests (done, live run pending keys)

What exists:

- `@kit/evals`: `scoreCase` (buckets: correct, wrong_flagged, wrong_unflagged, abstained,
  missed_flagged, missed_unflagged, extra), `summarizeReport` (abstention, over-flagging,
  verified-source share, accuracy, cost, time, critical failures list), a self-contained
  HTML report (summary first, one expandable row per case down to the value level), and a
  Node runner that loads case folders and runs `runPipelineInMemory` (the production stage
  functions) with recorded or live model calls.
- `pnpm replay --product <slug> [--case] [--tag] [--tier tier=provider:model] [--live]
  [--out] [--include-private]` writes `report.json` and `report.html` (default under
  `products/<slug>/replay-reports/`, gitignored) and exits 1 when the pass rule fails, 2 on
  usage errors.
- `products/statement-reconciler/scorer.ts`: scores statement amount, ledger amount and
  difference per finding, plus the summary balances.

Verified (recorded answers): 15 cases (all six finding kinds, 5 clean, 5 unfamiliar
layouts including scanned PDFs and spreadsheets, 3 deliberate model mistakes, 1 multi-page)
pass with 0 wrong-unflagged and 0 missed-unflagged. Every scripted model mistake is flagged.
A deliberately broken check in a test produces `wrong_unflagged` and exit code 1. CI runs
the replay set through `pnpm check`.

Waiting on you: the live run (`pnpm replay --product statement-reconciler --live`) needs the
model keys and your go-ahead; it also replaces the scripted recordings with real ones. Cost
figures in the current report come from scripted token counts, not real usage.

## Phase 2: Walking skeleton with product 1 (done)

What exists:

- `@kit/core`: `SourceRef`, `Sourced<T>`, `sourced()` and `sourcedRecord()` (one quote per
  printed line), `Verified<T>`, items and flags (kit flag codes), integer money with
  `parseAmount` (credit markers, separators, ambiguity), `parseDate` (ambiguous day/month is
  an error unless the org's order is set), key/name normalisers, schema-path helpers, and
  `definePack()` with build-time validation.
- `@kit/pipeline`: prepare (unpdf per-page text, scanned-page detection, SheetJS rows with
  row numbers, unreadable/encrypted/empty/oversized → `document_unreadable`), extract (PDF and
  images as files, spreadsheets as text with row numbers, split by page range above the
  provider limit), verify (quote on the page and value inside the quote; spreadsheet row
  contains the value), reference import with header aliases, checks, assemble, and
  `runPipelineInMemory()`.
- `@kit/server`: Drizzle schema and migration, org-scoped data layer (all D1/R2 access),
  pipeline Workflow, Hono routes for app info, runs, items (edit → correction, approve,
  reject, resolve flags, bulk approve unflagged), run approval (blocked by unresolved block
  flags), retry, exports, documents, reference import/search, usage, review-time heartbeat.
  Structured JSON logs with IDs only. Development sign-in on localhost only.
- `@kit/exports`: schema-driven CSV (BOM, CRLF, formula-injection protection).
- `@kit/testing`: synthetic statements in six formats (classic, single-amount,
  running-balance and scanned PDFs; XLSX; CSV) with matching ledger CSVs, planted
  discrepancies of every kind, a known answer file, and scripted model answers with optional
  deliberate mistakes (fabricated amount, wrong amount with a real quote, dropped line,
  abstention).
- `products/statement-reconciler`: pack (schemas, prompt, checks for all six finding kinds,
  statement arithmetic, total explanation), 15 synthetic cases with recorded (scripted)
  model answers, plain review page from `@kit/ui`.

Verified:

- Workers-runtime integration test (local D1, R2, Workflows; recorded model answers): import
  ledger → upload statement → run reaches review → planted discrepancies appear with
  verified PDF sources and correct differences → edit (stored as a correction; invalid edits
  rejected) → approve → CSV download containing the findings and the edit.
- A fabricated quote is marked unverified, flagged as blocking, and the run cannot be
  approved until it is resolved (pipeline unit test and runtime test).
- `pnpm --filter statement-reconciler dev` (after `db:migrate`): ledger import, upload and
  review work in the browser with the recordings; the production build contains no
  recordings.

Deferred:

- XLSX export (Phase 6, with product 2). Open-items statements (see decisions).
- Server-level isolation tests across routes (Phase 5, with real sessions).

## Phase 1: Model layer (done, live smoke pending keys)

What exists:

- `@kit/llm`: `createLlm(config, { driver, recorder, logger, onUsage })` with `extract()`
  (Zod-validated object) and `generate()` (text). Tiers map to models in
  `packages/llm/src/models.ts`, the only file with model IDs, prices (USD per MTok with
  effective dates) and provider limits (PDF pages, file and request size, checked today).
- Providers Anthropic and Gemini through the AI SDK v7; transports `direct`, `gateway` with
  request keys and `gateway` with stored keys, chosen by `LLM_TRANSPORT` / `LLM_GATEWAY_KEYS`.
  Gateway calls carry `cf-aig-metadata` (step, org, run), payload logging off and caching off
  unless enabled.
- Reliability: backoff retries, fallback to the tier's other provider, one schema repair
  with the validation errors attached, then a typed `schema_repair_failed` result. Per-tier
  timeouts. One usage record per attempt with tokens, integer micro-USD cost, latency,
  outcome and gateway log ID.
- Recording layer: `replay` (default in tests, fails on a miss), `record` (`LIVE_LLM=1`) and
  `live` (no saving, for private fixtures). Keys hash model, system text, parts with file
  hashes, and schema. File store for `fixtures/llm-cache/`.
- `@kit/testing`: scripted fake model (`createScriptedDriver`), and Node-only painters that
  draw one layout as a text PDF (pdf-lib) or a scanned-looking PNG/PDF (canvas).
- `pnpm llm:smoke` (tools/llm-smoke): per provider x transport, a text prompt and an
  extraction from a synthetic PDF and image, plus a model-list check; prints a table.
- Repo rule tests: no model SDK import or dependency and no model ID outside `packages/llm`.

Verified (offline): 33 `@kit/llm` tests cover tier resolution and overrides, final URL and
headers through the real SDK for all six provider/transport combinations, PDF parts, cache
headers, schema repair, fallback with backoff, missing credentials, cost by date and
long-prompt pricing, recorder hit/miss/record/live, and the model-list pagination.

Waiting on you:

- `pnpm llm:smoke` needs `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` and, for the gateway rows,
  `CF_ACCOUNT_ID`, `AI_GATEWAY_ID`, `CF_AIG_TOKEN` (in `.dev.vars` at the repo root or the
  environment). Gateway settings to create: authentication on, logging on, caching off
  (requests opt in), and for the stored-key rows, both provider keys stored in the gateway.

## Phase 0: Repository and tooling (done)

What exists:

- pnpm 12 workspaces (`packages/*`, `products/*`, `services/*`, `tools/*`), Turborepo, strict
  TypeScript (shared base plus worker, client and node configs), Biome, Vitest.
- Root scripts: `dev`, `build`, `test`, `typecheck`, `lint`, `format`, `check`, `replay`.
- GitHub Actions workflow `check` running `pnpm check` on push and pull request.
- `CLAUDE.md` (Appendix A plus toolchain notes), `docs/BUILD_SPEC.md`, this file,
  `docs/decisions.md`, `.gitignore`, `.dev.vars.example`.
- Kit packages from section 4. Two have Phase 0 code:
  - `@kit/core`: `defineProductConfig()` (slug, name, domains per environment, mail addresses,
    sign-up mode), validated with Zod.
  - `@kit/server`: `createProductWorker({ config })` with `GET /api/health`, a JSON 404 for
    unknown API routes, and fall-through to the static assets binding.
  - `llm`, `pipeline`, `ui`, `exports`, `billing`, `evals`, `testing`: placeholders.
- `products/_example`: React + Vite + Cloudflare Vite plugin, served as Worker static assets
  with the SPA fallback and the Worker running first for `/api/*`.
- `tools/repo-checks`: tests that every product's `wrangler.jsonc` agrees with its
  `product.config.ts`, that packages never import products, and that products import only
  `@kit/*`, third-party packages and their own folder.
- `tools/replay`: placeholder CLI that exits non-zero until Phase 3. `tools/new-product`,
  `tools/admin` and `services/billing-hub` are README placeholders.

Verified:

- `pnpm install && pnpm check` passes on a clean clone (lint, typecheck, 27 tests, build).
- `pnpm --filter _example dev` serves the hello page (checked in a headless browser: it
  renders "Hello from Example Product" and "API health: ok"), `GET /api/health` returns
  `{"ok":true,"product":"example"}`, unknown `/api/*` routes return a JSON 404, and client
  routes fall back to `index.html`.
- The health route test runs inside the Workers runtime through `@cloudflare/vitest-plugin`.

Deferred:

- Deploy jobs in CI (Phase 9, manual and secret-gated).
- Wrangler environments and Custom Domains (Phase 9).

Open questions for the next phases:

- Phase 1 needs Anthropic and Google AI Studio keys for the opt-in live smoke test, and an AI
  Gateway per product per environment for the gateway transport.
