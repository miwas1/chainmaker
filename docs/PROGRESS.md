# Progress

Updated at the end of every phase. Phases are defined in `docs/BUILD_SPEC.md`, section 14.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository and tooling | Done (2026-11-28) |
| 1 | Model layer (`@kit/llm`) | Done (2026-11-28), live smoke test waiting for keys |
| 2 | Walking skeleton with product 1 (statement reconciler) | Done (2026-11-28) |
| 3 | Replay tests | Done (2026-11-28), live run waiting for keys |
| 4 | Dynamic UI | Done (2026-11-28) |
| 5 | Accounts, isolation, metering | Not started |
| 6 | Product 2 (quote comparison), then consolidate | Not started |
| 7 | Email intake and product 3 (email-to-order desk) | Not started |
| 8 | Payments | Not started |
| 9 | Ready to deploy | Not started |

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
