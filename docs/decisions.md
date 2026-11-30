# Decisions

Dated log of choices between real alternatives. Newest at the bottom. Each entry: context,
choice, reason.

## 2026-11-28: Toolchain versions

- Context: section 3 asks for current stable versions, recorded here.
- Choice: Node 22.12+ (`.nvmrc` = 22), pnpm 12.23.0, Turborepo 2.11, TypeScript 7.0.2,
  Biome 2.6.9, Vitest 5.1, Vite 8.4, `@cloudflare/vite-plugin` 1.70, Wrangler 4.169,
  `@cloudflare/vitest-plugin` 1.10, `@cloudflare/workers-types` 5.20261128, Hono 4.13,
  React 19.3, Zod 4.6.
- Reason: the `latest` tag on npm for each package on 28 Nov 2026. The Cloudflare Vite plugin
  is on v1 (stable); v2 is in beta and not used.

## 2026-11-28: Workers Vitest integration package name

- Context: section 3 says the package was renamed during 2026 and asks to verify.
- Choice: `@cloudflare/vitest-plugin`, configured with `cloudflareTest()` in `vitest.config.ts`.
- Reason: `@cloudflare/vitest-pool-workers` is deprecated on npm with the message "renamed to
  @cloudflare/vitest-plugin". Integration tests use `exports.default.fetch()` from
  `cloudflare:workers`, as in the current "Write your first test" guide.

## 2026-11-28: Internal packages export TypeScript source

- Context: kit packages could be built to `dist/` or consumed as source.
- Choice: each `@kit/*` package's `exports` points at `src/index.ts`; there is no build step.
- Reason: Vite, Vitest, Wrangler (esbuild) and `tsc` with `moduleResolution: bundler` all read
  TypeScript directly, so there is no build ordering to manage. Revisit only if a package is
  ever published.

## 2026-11-28: Worker types from `@cloudflare/workers-types`

- Context: Cloudflare recommends `wrangler types`, which generates a large per-project file.
- Choice: use the `@cloudflare/workers-types` package, plus a small `env.d.ts` per product that
  declares the main module so `exports.default` is typed in runtime tests.
- Reason: avoids committing generated files in every product. Revisit in Phase 2 when bindings
  grow, if deriving `Env` from `wrangler.jsonc` would catch real mistakes.

## 2026-11-28: Three shared tsconfigs

- Context: section 4 puts `worker.ts` and `client.tsx` in the same product folder, but the
  Workers runtime types and the DOM library declare conflicting globals.
- Choice: root `tsconfig.worker.json`, `tsconfig.client.json` and `tsconfig.node.json`, all
  extending `tsconfig.base.json`. Each product has three small tsconfigs that pick files.
- Reason: one strict base, no conflicting globals, and product configs stay two lines each.

## 2026-11-28: What `pnpm check` runs

- Context: section 14 says `check` runs "all of them"; Appendix A says lint + typecheck + test.
- Choice: `pnpm check` = `biome check .` then `turbo run typecheck test build`.
- Reason: including `build` means a product that no longer builds fails the check, and CI
  (section 3: lint, typecheck, test, build) runs exactly `pnpm check`.

## 2026-11-28: pnpm 12 build scripts and version switching

- Context: pnpm 12 fails `install` when a dependency's build script has not been approved.
  Separately, an older global pnpm (10.x) that auto-switches to 12 leaves pnpm 12's
  placeholder binary in place, and Turborepo then fails with "Exec format error".
- Choice: approve `esbuild`, `workerd` and `sharp` under `allowBuilds` in
  `pnpm-workspace.yaml`. Document installing pnpm 12 with corepack or the standalone
  installer (README, CLAUDE.md). CI uses `pnpm/action-setup`, which installs it properly.
- Reason: these three need their install scripts (native binaries); nothing else does.

## 2026-11-28: Biome does not format Markdown

- Context: Biome 2.6 formats Markdown and would reflow tables in the docs.
- Choice: exclude `**/*.md` in `biome.json`.
- Reason: `docs/BUILD_SPEC.md` stays a verbatim copy of the brief, and docs keep the layout
  they were written in.

## 2026-11-28: `tools/repo-checks`

- Context: section 4 and Appendix A state rules (packages never import products, products are
  independent, `wrangler.jsonc` agrees with `product.config.ts`) that need tests.
- Choice: a `tools/repo-checks` workspace package whose Vitest suite enforces them. It is not
  in the section 4 layout. Phase 1 adds the model ID/SDK rule; Phase 8 the payment key rule.
- Reason: one place for repo-wide rules, run by `pnpm check` and CI.

## 2026-11-28: Product slugs and the `_example` folder

- Context: the spec names the placeholder `products/_example` and runs
  `pnpm --filter _example dev`.
- Choice: folder and package name `_example`; slug and Worker name `example`. Slugs are
  restricted to lowercase letters, digits and dashes, starting with a letter.
- Reason: slugs double as Worker names and may appear in hostnames, so they stay DNS-safe.
  The underscore only marks the folder as a placeholder.

## 2026-11-28: `createProductWorker` in Phase 0

- Context: Phase 0 needs a Worker with `GET /api/health`; the pack contract arrives in Phase 2.
- Choice: a minimal `createProductWorker({ config })` in `@kit/server` (marked
  `@provisional`) that serves `/api/*` with Hono and hands other requests to `ASSETS`.
- Reason: the product's `worker.ts` already has its final shape, and the signature becomes
  `createProductWorker(pack, options)` in Phase 2.

## 2026-11-28: Vendor docs notes

- Cloudflare's Vite plugin page now recommends "Vite+" and `cf build`/`cf deploy` for new
  projects. The plugin itself remains supported and stable, so section 3 stands; noted here
  because the spec says vendor docs win on conflicts.
- The Cloudflare plugin for Claude Code (section 2.3) is not installed in this cloud session.
  Docs were read directly from developers.cloudflare.com (Markdown via `index.md`).

## 2026-11-28: AI SDK v7 call shape

- Context: AI SDK v7 (`ai` 7.0) replaced `generateObject` with `generateText` plus
  `Output.object()`, and `@ai-sdk/google` now exports `createGoogle`.
- Choice: the AI SDK driver calls `generateText` with `Output.object({ schema: jsonSchema(...) })`
  for extraction and plain `generateText` for text. Images and PDFs are `file` parts.
- Reason: current documented API (bundled docs in `node_modules/ai/docs`).

## 2026-11-28: Our own retries, fallback and repair under a driver interface

- Context: the AI SDK can retry internally, but fallback across providers, schema repair and
  the recording cache need to see every attempt.
- Choice: `@kit/llm` calls a `ModelDriver` (one call to one model) with SDK `maxRetries: 0`.
  `createLlm` does backoff retries (2 by default), falls back to the other provider, repairs
  once, and emits one usage record per attempt. Only classified provider errors
  (`LlmCallError`) are retried or trigger fallback; anything else surfaces immediately.
- Reason: one place for reliability logic, testable with a scripted driver.

## 2026-11-28: AI Gateway request details

- Context: section 6.4 asks to verify header names and URL construction.
- Choice: base URLs `.../{account}/{gateway}/anthropic/v1` and `.../google-ai-studio/v1beta`
  (the gateway path plus the version path each SDK expects; tested). Stored-key mode passes a
  placeholder key to the SDK and strips `x-api-key` / `x-goog-api-key` / `authorization` in a
  custom fetch. Per request: `cf-aig-metadata` (step, orgId, runId, product; the gateway keeps
  at most five entries), `cf-aig-collect-log-payload` (false unless GATEWAY_LOG_PAYLOADS=true),
  and `cf-aig-skip-cache: true` unless caching is on, in which case `cf-aig-cache-key` and
  `cf-aig-cache-ttl` opt the request in.
- Reason: Cloudflare's provider, authentication, caching, logging and metadata pages (Nov 2026).
- Vendor note: Cloudflare now recommends the REST API at api.cloudflare.com for new
  integrations; provider-native endpoints "continue to work", so section 3 stands.
- Verify: the gateway log ID is read from a `cf-aig-log-id` response header. The pages read
  did not name this header; confirm on the first live call.

## 2026-11-28: Cost as integer micro-USD with dated prices

- Context: the price table must survive announced price changes (Gemini 4 Argon doubles on
  1 Dec 2026; Gemini 3.8 Flash on 1 Jan 2027).
- Choice: prices are USD per million tokens with a `from` date; cost is stored as integer
  micro-USD (USD per MTok equals micro-USD per token). Claude Haiku 5.5's long-prompt prices
  apply above 100k input tokens.
- Reason: no floats in stored amounts, and costs stay right across price changes.

## 2026-11-28: Model IDs not yet confirmed via list endpoints

- Context: section 6.3 asks to confirm IDs against the providers' model-list endpoints.
- Choice: IDs match the vendors' model pages (checked today). `pnpm llm:smoke` checks them
  against `/v1/models` (Anthropic) and `/v1beta/models` (Gemini) once keys exist.
- Reason: the list endpoints need API keys, which have not been supplied yet.

## 2026-11-28: Smoke test lives in tools/llm-smoke

- Context: the smoke test needs synthetic PDF and image fixtures from `@kit/testing`, which
  depends on `@kit/llm`.
- Choice: `tools/llm-smoke` (run by `pnpm llm:smoke`). It reads model IDs from
  `DEFAULT_TIERS`, so no model ID appears outside `packages/llm`.
- Reason: avoids a dependency cycle and keeps the model-ID rule intact.

## 2026-11-28: Recording replay with fallback

- Context: when a recording was made, the primary model may have failed and the fallback
  answered, so only the fallback's response is in the cache.
- Choice: in replay mode a miss on the primary tries the fallback's recording; the call fails
  with `RecordingMissError` only when every candidate misses.
- Reason: replay reproduces what happened when recording, and still fails on a real miss.

## 2026-11-28: Line-level sources with `sourcedRecord`

- Context: section 5.2 wraps every field in `Sourced<T>`. A quote per field makes the model
  copy the same line five times per statement line.
- Choice: `sourced(schema)` for single values and `sourcedRecord({...})` for values printed
  together (a statement line). A record carries one quote/page/row; code checks the quote on
  the page and that each field's value appears inside it, then gives every field its own
  `Sourced<T>`.
- Reason: same provenance guarantee per value, far fewer output tokens.

## 2026-11-28: Values must appear in their quote

- Context: a model can quote a real line but report a different value; checking only that
  the quote exists would mark a wrong value "verified" (the worst failure).
- Choice: verification also checks the value is printed inside the quote. Numbers must match
  a whole printed number regardless of separators ("1284.50" matches "1,284.50", "10" does
  not match inside "14/10/2026"). Enums are not checked this way.
- Reason: closes the "real quote, wrong value" gap; tested.

## 2026-11-28: Amounts and dates are extracted as printed and parsed in code

- Context: section 6.7 keeps arithmetic and conversions out of the model.
- Choice: the model returns amounts and dates exactly as printed; `parseAmount` and
  `parseDate` in `@kit/core` convert them. Separators that could mean thousands or decimals,
  and day/month order that could swap, are reported as ambiguous (a flag) unless the org's
  setting decides.
- Reason: no guessing; conversions are tested code.

## 2026-11-28: The statement must add up

- Context: if the model drops or misreads a line, every check downstream is wrong.
- Choice: the reconciler checks opening balance + extracted lines = closing balance. A gap is
  a run-level block flag and a review flag on every item from that statement. The summary
  also requires the items to explain statement minus ledger exactly (`total_mismatch` block).
- Reason: turns silent model omissions into flags; the model-error replay cases prove it.

## 2026-11-28: Synthetic recordings until keys exist

- Context: tests must run offline in replay mode, but there are no API keys yet.
- Choice: `pnpm --filter statement-reconciler fixtures` generates the cases and records the
  scripted fake model's answers into `fixtures/llm-cache` through the real `createLlm`
  record path. `meta.json` marks them `recordedWith: "scripted"`. With keys,
  `LIVE_LLM=1` replaces them with real recordings using the same keys.
- Reason: tests exercise exactly the replay path real recordings will use.

## 2026-11-28: Activity statements only, for now

- Context: suppliers send activity statements (opening balance plus transactions) and
  open-items statements (unpaid invoices only). The checks differ.
- Choice: product 1 handles activity statements; the generator only produces them.
- Reason: smallest correct scope. Open-items support should follow real pilot statements.

## 2026-11-28: One step per document, verify inside the extract step

- Context: section 7.1 lists verify as its own stage.
- Choice: the stage functions stay separate in `@kit/pipeline`, but the Workflow runs
  verification inside each document's extract step (it is pure and cheap), then one
  check-and-assemble step. Step retries: prepare 2, extract 1 (the model layer already
  retries and falls back), check 1.
- Reason: fewer steps, same idempotency; a failed document retries alone.

## 2026-11-28: Development identity until Phase 5

- Context: routes are org-scoped, but Better Auth arrives in Phase 5.
- Choice: `DEV_AUTH=true` (local vars only) signs requests in as a seeded org, and only when
  the request host is localhost. Anything else gets 401.
- Reason: lets the walking skeleton run end to end without an auth bypass that could reach
  production.

## 2026-11-28: Replay recordings in local dev

- Context: `pnpm --filter <product> dev` must work offline.
- Choice: with `LLM_MODE=replay` (local vars), the Worker serves recordings loaded through a
  lazy `import.meta.glob`, guarded by `import.meta.env.DEV` so production builds drop it
  (checked: no recordings in the built bundle).
- Reason: offline development with the same recordings the tests use.

## 2026-11-28: Removed products/_example

- Context: the Phase 0 placeholder had no pack, and `createProductWorker` now takes one.
- Choice: deleted it; `products/statement-reconciler` is the reference product, and
  `tools/new-product` (Phase 6) will scaffold from the real products.
- Reason: a dummy pack would be code to maintain with no user.

## 2026-11-28: SheetJS from its own CDN

- Context: the `xlsx` package on npm is frozen at 0.18.5 with known advisories; SheetJS
  publishes current versions on cdn.sheetjs.com.
- Choice: `xlsx` 0.20.3 from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`.
- Reason: current, maintained build that runs in Workers.

## 2026-11-28: Drizzle 0.45 / drizzle-kit 0.31 (stable)

- Context: Drizzle's docs now describe the v1 release candidate (folder-per-migration
  layout); npm `latest` is 0.45 / 0.31, which writes flat `0000_name.sql` files.
- Choice: the stable line. Migrations live in `packages/server/migrations` and each product's
  `wrangler.jsonc` points `migrations_dir` there, so `wrangler d1 migrations apply` and the
  Vitest `applyD1Migrations` helper both use them. Revisit when v1 is stable.
- Reason: avoid release-candidate tooling in the base of every product.

## 2026-11-28: Scoring details for replay tests

- Context: section 11.3 defines six buckets but leaves some edges open.
- Choice: values are scored per field per item (plus summary fields). A wrong value counts as
  flagged only when a flag on that item covers the field (or has no path, i.e. covers the
  whole item); a run-level flag does not excuse a wrong item value. An expected item that is
  missing counts as `missed_flagged` (a seventh bucket) when a run-level blocking flag exists,
  because the run cannot be approved until someone looks. Summary values are covered by any
  run-level review or blocking flag. Over-flagging = correct item values that carry a flag.
- Reason: strict where it matters (wrong values must be flagged where they are), and honest
  about misses the reviewer is forced to investigate.

## 2026-11-28: Scorer outside the pack

- Context: section 5.5 shows `evals` inside `definePack`.
- Choice: each product has `scorer.ts` (`defineScorer`) with the answer-file schema, value
  mapping, flag coverage, pass rule and display formatting. `pnpm replay` loads `pack.ts`
  and `scorer.ts` by convention.
- Reason: keeps evaluation code out of the production Worker bundle.

## 2026-11-28: Private cases are live-only

- Context: section 6.6 forbids recording responses for `fixtures/private/`.
- Choice: `pnpm replay --include-private --live` runs private cases with the recorder in
  `live` mode (nothing saved); without `--live` they report an error instead of running.
- Reason: the rule holds by construction.

## 2026-11-28: UI stack versions and structure

- Context: section 3 names Tailwind, shadcn/ui-style components and TanStack Query, Router
  and Table.
- Choice: Tailwind 4.3 through `@tailwindcss/vite`; owned primitives in
  `packages/ui/src/components`; TanStack Query 5, Router 1 (code-based routes, browser
  history) and Table 9 (`useTable` with `tableFeatures`; grouping is done in the panel);
  PDF.js 6 (`pdfjs-dist`, lazy-loaded) with its text layer for quote highlighting.
- Reason: current stable versions; Table 9's API differs from v8 and was read from its
  bundled docs.

## 2026-11-28: No Hono RPC client in the browser

- Context: section 3 suggests Hono's typed RPC client for the UI.
- Choice: a small typed fetch client in `@kit/ui` with structural response types.
- Reason: the RPC client needs the server's app type, which pulls Workers types and server
  code into the browser type-check. Revisit if the API surface grows large enough to drift.

## 2026-11-28: Manifest details

- Context: section 10.2 sketches the manifest.
- Choice: `defineUi()` validates shape; `definePack()` checks every path (summary fields,
  table/compare/form paths, run columns, inputs, reference sets, field hints) and fails with
  e.g. `ui.views.review.panels[2].columns[7]: "dueDate" is not a path in the item schema`.
  Exports may omit `columns`; they then follow the review table (plus finding, status and
  flags), so one manifest line adds a field to both table and export. Widgets come from the
  schema (money and quantity are recognised by shape) and an optional `format` hint.
- Reason: products stay data, and mistakes fail at build time.

## 2026-11-28: Keyboard shortcuts beyond the list

- Context: section 10.3 lists next/previous, approve/edit/reject, next flagged, open source
  and approve all unflagged.
- Choice: also `C` (mark the item's flags checked), `Ctrl/⌘+Enter` (approve the run) and `X`
  (export after approval), so a review can finish without the mouse.
- Reason: the Phase 4 test requires keyboard review end to end, including approval and export.

## 2026-11-28: Browser test runs against `vite dev`

- Context: one browser test must cover upload to export.
- Choice: `pnpm --filter statement-reconciler test:browser` migrates a throwaway local D1
  (`KIT_PERSIST_DIR`), starts `vite dev` and drives it with Playwright 1.63 (pinned to the
  version whose Chromium is preinstalled in the build container; CI installs it). It runs as
  its own CI job after `check`, not inside `pnpm check`.
- Reason: realistic end to end without slowing every local check.

## 2026-11-28: Better Auth setup

- Context: section 3 asks for Better Auth with organizations on D1 through Drizzle, and to
  verify the current D1 guidance.
- Choice: Better Auth 1.7 with `@better-auth/drizzle-adapter` (now a separate package),
  `transaction: false` (D1 has no transactions, per the Better Auth docs), auth tables
  generated by the Better Auth CLI (`pnpm --filter @kit/server auth:schema`) into
  `src/db/auth-schema.ts` and migrated with drizzle-kit alongside the kit tables. Client IP
  from `CF-Connecting-IP`; Node compatibility is on by default at our compatibility date.
  Roles owner / reviewer / viewer are custom access-control roles; owners keep Better Auth's
  default member and invitation permissions, the other roles get none.
- Reason: current docs (Cloudflare guide, Drizzle adapter, organization plugin, Nov 2026).

## 2026-11-28: Identity and roles are decided on the server

- Context: section 10.4 says the client never decides access.
- Choice: every `/api` request resolves the session, the active organisation and the
  member's role from D1. Product actions are checked against the role on the server (role is
  checked before run state, so the answer is a consistent 403). Nav entries a role may not see
  are removed from the served manifest. The localhost development sign-in remains as an
  opt-in (`DEV_AUTH=true`), off by default; local development uses real sign-up.
- Reason: one place for access rules; tested with two orgs and three roles.

## 2026-11-28: Sign-up modes

- Context: section 10.6 defines `open` and `invite` sign-up.
- Choice: `open` lets anyone sign up and create an organisation (the UI calls Better Auth's
  sign-up then organisation create). `invite` blocks sign-up unless a pending invitation
  exists for the email (a Better Auth before-hook) and disables organisation creation.
- Reason: matches the spec with no custom auth endpoints.

## 2026-11-28: UI overrides are validated twice

- Context: section 10.4: invalid overrides are ignored and logged, never served.
- Choice: `PUT /api/ui-overrides` rejects overrides that fail the schema or name unknown
  paths (422). When serving, the stored override is applied to a copy and re-validated; if
  it fails (for example after a pack change removed a field) the pack's manifest is served
  and a warning with the problem count is logged.
- Reason: owners get immediate feedback, and pack upgrades can never break an org's screen.

## 2026-11-28: Quotas and rate limits

- Context: section 12 asks for per-org run and page quotas, upload size limits and rate
  limits on auth and upload routes.
- Choice: quotas per calendar month (UTC) from `org_settings.quotas` (set by the operator,
  not editable by owners; Phase 8 takes them from the plan). `/api/app` reports usage against
  them; the UI warns at 80% and the server blocks new runs at 100% (429). Uploads: 30 per
  minute per org with a fixed-window counter in D1. Auth: Better Auth's database-backed
  limiter (sign-in 5/min, sign-up 5/5 min, password reset 3/5 min per IP).
- Reason: simple, testable, no extra bindings.

## 2026-11-28: Unit prices in integer micro-units

- Context: normalised unit prices are rarely whole minor units ($12.50 per box of 100 is
  $0.125 each) and the rule is no floats.
- Choice: `PreciseMoney { amountMicros, currency }` (1e-6 of the major unit) with BigInt
  arithmetic and half-even rounding once per division. Printed prices stay `Money`; only
  derived unit prices and landed costs are precise. Exports and the UI print up to 4 decimals.
- Reason: exact, comparable integers; the rounding rule is one function with tests.

## 2026-11-28: Units, pack sizes and rates come from code and the org's tables

- Context: quotes mix "each", "box of 100", "pack of 50", "dozen" and several currencies.
- Choice: `parseUnit` reads the pack size printed on the quote; other units resolve through
  the org's units table (unit → base unit × factor). Currency conversion uses only the org's
  rates table. A unit or currency that cannot be resolved leaves the converted value null and
  raises a flag (`pack_size_missing`, `unit_ambiguous`, `unit_mismatch`, `rate_missing`).
- Reason: conversions are arithmetic, so they are code; the customer owns the rates.

## 2026-11-28: Compare panel drives the XLSX pivot

- Context: buyers want the comparison grid as a workbook.
- Choice: an XLSX export takes its pivot (group, rows, columns, value) from the review
  screen's `compare` panel, so the sheet matches what was reviewed. A second sheet lists every
  item with all columns. CSV/XLSX columns default to the review table's columns, with headers
  humanised and the item kind as the first column.
- Reason: one definition for screen and file; no second mapping to keep in sync.

## 2026-11-28: Info flags do not count as "needs review"

- Context: product 2 marks a quoted lead-time range as info. Counting it made clean cases
  look flagged and reordered the compare grid.
- Choice: `flagRank` and the replay "flagged" test ignore `info` flags; only `review` and
  `block` make a value flagged.
- Reason: info is context, not a problem to resolve.

## 2026-11-28: Documents are ordered by upload time, then filename

- Context: suppliers in the compare grid appeared in a nondeterministic order.
- Choice: `documents.listByRun` orders by `created_at`, then filename.
- Reason: stable output for review, exports and tests.

## 2026-11-28: Product-specific generators live in the product

- Context: consolidation. The statement and quote document generators sat in
  `@kit/testing`, but each was used by one product.
- Choice: moved to `products/<slug>/scripts/documents.ts`. `@kit/testing/node` keeps only the
  shared painters (`renderTextPdf`, `renderScannedPdf`, `renderScanPng`, `seededRandom`,
  `formatAmount`). Money schemas used by both products moved into `@kit/core`.
- Reason: the kit holds only what more than one product uses.

## 2026-11-28: Scaffold from a template folder, verified in CI

- Context: `pnpm new-product` must produce a product that builds, runs and passes a test
  with no edits.
- Choice: `tools/new-product/template` is a small working product with `__SLUG__`,
  `__NAME__`, `__DOMAIN__` and `__DATE__` placeholders (date copied from the existing
  products). The CLI validates the slug (it names the Worker, D1 database and R2 bucket) and
  the hostname, refuses to overwrite, then installs and records the sample case. The CI
  `scaffold` job scaffolds, typechecks, tests and builds a throwaway product on every push.
- Reason: a template is easier to read and change than generated strings, and CI stops it
  drifting from the kit.

## 2026-11-28: Fixture case folders are not formatted by Biome

- Context: the fixture scripts write JSON with `JSON.stringify(_, null, 2)`; Biome reformats
  short arrays, so every regeneration showed changes.
- Choice: `**/fixtures/cases` joins `**/fixtures/llm-cache` in Biome's ignore list.
- Reason: generated data should match its generator byte for byte.

## 2026-11-28: Email intake: one address per org, DMARC plus allowlist

- Context: section 12 requires mail only for known org addresses and from allowlisted
  senders. Cloudflare's docs (email-service, read today) say the first
  `Authentication-Results` header is Cloudflare's (`mx.cloudflare.net`); later ones may be
  sender-supplied.
- Choice: each org gets a random local part (`orders-<10 chars>`) on the product's intake
  domain (`EMAIL_INTAKE_DOMAIN`); owners can rotate it. The handler requires `dmarc=pass` in
  the first Authentication-Results header from `mx.cloudflare.net` (off only with
  `EMAIL_REQUIRE_DMARC=false`, local vars) and checks the header From address (the
  DMARC-aligned identity, not the envelope sender, which is often a bounce address) against
  the org's allowlist of exact addresses or `@domain` entries (that domain only).
- Reason: a random address cannot be guessed, DMARC stops spoofed From headers, and the
  allowlist is the org's own control.

## 2026-11-28: Resolving the org from an intake address

- Context: "every query is org-scoped", but inbound mail arrives before any org is known.
- Choice: `resolveIntakeAddress(storage, localPart)` in the data layer returns only an org
  ID (like resolving a session); everything after it uses `createOrgData` for that org.
  Rejections for unknown addresses are audited under the reserved org ID `_system`, readable
  only by the operator.
- Reason: one narrow, reviewed exception instead of unscoped queries in handler code.

## 2026-11-28: What an email run contains

- Choice: the raw message is stored in R2 (`runs/<id>/email/message.eml`). The body becomes
  `email.txt` with From, To, Date and Subject lines above the text (HTML-only bodies are
  converted to text), so quotes can point at the sender and subject. Attachments the pack's
  attachment input accepts become documents; images embedded in the HTML body (signatures)
  are ignored; unsupported or excess (over 10) attachments are skipped and raise an
  `attachments_skipped` review flag on the run, so an order in a .docx is never silently
  missed. Messages over 25 MiB (Email Routing's limit) are rejected before parsing, and
  postal-mime runs with lower nesting and part limits than its defaults.
- Reason: the reviewer sees everything that arrived, and nothing unread passes unflagged.

## 2026-11-28: Open: Email Routing on an intake subdomain

- Context: Cloudflare's docs: Email Routing works on subdomains, but catch-all rules are
  apex-only, and a domain allows 200 routing rules.
- Options: (a) `in.<domain>` with one literal rule per org address pointing at the Worker,
  created when an owner sets up intake (needs an API token with Email Routing rights; caps at
  200 orgs per subdomain); (b) a separate zone used only for intake, whose apex catch-all
  sends everything to the Worker (no per-org rules, no cap).
- Status: the code supports both (it only checks `EMAIL_INTAKE_DOMAIN`). The choice needs the
  user's decision and Cloudflare account before Phase 9's deploy.

## 2026-11-28: Model-assisted matching (`ctx.match`)

- Context: section 7.4: code retrieves candidates, the model picks or abstains, the result
  carries the candidate's source; abstention or low margin becomes `low_confidence_match`.
- Choice: candidates come from the reference set's keyword search (top 8, at most 12 sent).
  The model answers `{ choice, confidence: high | low, reason }`. Code maps a null choice or
  an id it did not offer to `abstained`, a low-confidence pick to `low_confidence`, and makes
  no call when there are no candidates. The prompt treats the item text as untrusted data.
  The tier defaults to `fast`.
- Reason: the model only chooses among what code offers, so it cannot invent a SKU.

## 2026-11-28: Learning and re-deriving after review (`learn`, `result.revise`)

- Context: section 15.3: approving a corrected SKU match adds or updates the alias.
  Building it showed a second need: a corrected SKU changes the selling unit and pack size,
  so the converted quantity would otherwise stay as computed for the old SKU (a wrong value
  with no flag).
- Choice: `learn` runs at approval for items the reviewer edited or confirmed (resolved a
  flag on); returned rows are validated against the set's row schema and upserted by key
  into a new version of the set (copying the active one), audited as `reference.learned`.
  A failure never undoes the approval. `result.revise` runs after every edit with the run's
  reference data and returns the item's data and flags; the order desk uses it to recompute
  quantity and unit from what the customer printed and to block SKUs not in the catalog.
- Reason: learning stays versioned and auditable like imports, and edits cannot leave stale
  derived values behind.

## 2026-11-28: An unflagged empty value is a miss

- Context: the scorer put any expected value that came back empty in "abstained", which
  never fails a case, so a silently dropped quantity would pass.
- Choice: empty with a flag covering the field → `abstained`; empty with no flag →
  `missed_unflagged` (fails the default rule). The same applies to summary values, where an
  expected empty value that comes back empty is now correct.
- Reason: "A wrong value with no flag is the worst bug"; leaving a value out without saying
  so is the same bug. Products 1 and 2 still pass.

## 2026-11-28: Order desk: what blocks and what asks for review

- Choice: blocks (cannot approve until fixed or the line is rejected): missing, unknown or
  conflicting unit, pack-size conflict, quantity not a clear number, part number matching
  nothing, a SKU not in the catalog, an alias pointing at a discontinued SKU, unverified
  quantity, unit or part number. Review: every description match the first time a customer
  part number is seen (confirming or correcting it teaches the alias), low-confidence
  matches, possible duplicates (same SKU twice, often the body repeating the attached PO),
  ambiguous dates, unknown customer. Each line's key is its printed part number plus
  occurrence, so a dropped or merged line never shifts the others in scoring.
- Reason: section 15.3 marks unit and pack-size problems as `block`; a line that cannot be
  keyed correctly should not be approvable either.

## 2026-11-28: Exports in the org's own import layout

- Context: section 15.3: "draft order as CSV in a column layout the user can configure".
- Choice: export columns derived from the review table now use the org's resolved manifest,
  so the interface overrides owners already have (hide, reorder, relabel) shape the file.
  `reviewColumns: false` leaves out kind, review status and flags for import files.
- Reason: no second configuration screen, and the file matches what the reviewer saw.

## 2026-11-28: Product identity at the hub comes from service-binding props

- Context: section 13.2 asks to verify whether a service binding can pin the caller.
  Cloudflare's docs (read today): a service binding can carry `props`, read by the callee as
  `this.ctx.props`, and only someone who can deploy the calling Worker can set them.
- Choice: each product binds `BILLING` to the hub's named entrypoint `BillingApi` with
  `props: { product: "<slug>" }`; the hub takes the product only from there, and every
  checkout and subscription lookup is scoped to it. A repo check fails if a product's props
  name another slug. Verified locally: the binding and props work across Vite dev sessions.
- Reason: one product cannot pass another product's slug.

## 2026-11-28: Stripe over fetch, verified by hand

- Context: Stripe's docs (read today) document manual signature verification (HMAC-SHA256
  of `t.rawBody`, any `v1`, five-minute tolerance) and the current API version
  `2026-11-18.endive`; the SDK's Workers helpers could not be confirmed from the docs.
- Choice: plain `fetch` with form encoding, `Stripe-Version` pinned, manual verification.
  The period end is read from `items.data[].current_period_end` (it moved off the
  subscription), and the invoice's subscription from `parent.subscription_details` with the
  old field as a fallback.
- Reason: no SDK to keep compatible with the Workers runtime; behaviour pinned to a version.

## 2026-11-28: Paystack from its SDK, unverified parts fail closed

- Context: paystack.com/docs returned 403 to automated reads.
- Choice: endpoints and request fields follow Paystack's official SDK
  (`@paystack/paystack-sdk` 1.2.2, generated from its OpenAPI spec): `/transaction/initialize`
  with `plan`, `/transaction/verify/:reference`, `/plan`, `/subscription/:code`,
  `/subscription/:code/manage/link`. Webhooks are accepted only with a valid
  `x-paystack-signature` (HMAC-SHA512 of the raw body with the secret key); the newer
  `Paystack-Signature` scheme the spec mentions is rejected until its format is confirmed.
  Response fields are read defensively. Event IDs are derived (`event:reference` or code)
  because the payloads carry no event ID.
- Reason: wrong guesses must reject, not accept. The first real test-mode run confirms or
  corrects these, and replay-style sample payloads in the hub tests are updated then.

## 2026-11-28: Hub admin and fake routes are off unless enabled

- Context: section 13.2 lists only the two webhook routes as public, but the operator CLI
  needs to sync plans (which needs the hub's keys) and list undelivered events.
- Choice: `/admin/*` exists only while `HUB_ADMIN_TOKEN` is set (constant-time bearer check;
  otherwise 404), so production can keep it unset and set it briefly when needed, or put it
  behind Cloudflare Access. `/fake/*` exists only with `FAKE_PROVIDER=true` (local vars).
  Products have the same pattern for `/api/admin/*` with `ADMIN_TOKEN`.
- Reason: no standing public surface beyond the webhooks.

## 2026-11-28: Plan state is computed lazily and corrected daily

- Choice: trial end, grace end, cancelled-at-period-end and manual-until are time rules
  applied whenever a plan is read (and saved, audited and notified when they change), plus a
  daily cron that does the same for every org, sends trial-ending notices and asks the hub
  for each provider-sourced subscription's state to correct drift. Events are idempotent
  (applied-event IDs per org; payments unique by reference, kind and status); period ends
  only move forward; events for another subscription than the current one are ignored.
- Reason: access is right even if a webhook is late or lost, and replays change nothing.

## 2026-11-28: Read-only blocks new work, never data

- Choice: `read_only` and over-limit block new runs (upload and email), reference imports
  and invitations with 402 and a plain message; viewing, reviewing, approving, exporting and
  downloading always work. Seats count members plus pending invitations. Plan limits and
  operator quotas combine as the stricter of the two.
- Reason: section 13.4: never lock a customer out of their own data.

## 2026-11-28: Local multi-Worker development runs under the Vite plugin

- Context: products run under `vite dev`; a hub under `wrangler dev` was not visible to them
  in the local dev registry, while Vite sessions saw each other.
- Choice: the hub also runs under `@cloudflare/vite-plugin` (`pnpm --filter billing-hub
  dev`, port 8787). Products return customers to the host they came from (the request
  origin), so several products on different local ports work side by side.
- Reason: one way to run every Worker locally, and service bindings connect.

## 2026-11-28: Three deployed environments, each self-contained

- Context: Cloudflare's docs (read today): named environments inherit settings such as
  `main`, `routes`, `triggers` and `observability` but not bindings or vars; a service
  binding in an environment must target the suffixed Worker name.
- Choice: `dev` (workers.dev, fake payments), `staging` and `production` (Custom Domains;
  production also turns off workers.dev and preview URLs). Every environment lists its own
  D1, R2, Workflow, `send_email` and `BILLING` (→ `billing-hub-<env>`) bindings and its own
  vars, with deployed settings stated explicitly. Worker names are `<name>-<env>`.
- Reason: no environment can silently use another's data, and nothing local leaks into a
  deploy.

## 2026-11-28: Build per environment, deploy the build

- Context: the Vite plugin selects the Wrangler environment at build time with
  `CLOUDFLARE_ENV` and writes a flattened config that plain `wrangler deploy` uses
  (confirmed locally with `--dry-run`).
- Choice: products deploy with `CLOUDFLARE_ENV=<env> vite build` then `wrangler deploy`;
  migrations run against the source config with `--env`. The hub has no client, so it deploys
  with `wrangler deploy --env <env>` directly.
- Reason: one build path for local, CI and manual deploys.

## 2026-11-28: Deploys are opt-in and guarded

- Choice: deploy workflows exist but do nothing until `DEPLOY_ENABLED=true`; production
  needs a manual run and the `production` environment's reviewers; every deploy runs
  `pnpm check` and `pnpm deploy-check` (no placeholder IDs, hostnames or account ID).
- Reason: the working agreement: never deploy without the owner's go-ahead, and the owner
  runs the first deploys.

## 2026-11-28: In-app replay sets run through the pipeline Workflow

- Choice: a replay set run is a pipeline Workflow instance with an `evalResultId`: one
  step per case (the same `runPipelineInMemory` and scorer as the CLI), then a combined
  report in the org's R2 prefix. Cases are checked against the org's active reference data,
  the expected answer is validated against the product's scorer on upload, model calls are
  recorded in `llm_calls` under `eval:<result id>`, and runs need an entitled plan. The
  HTML report is served with a restrictive Content-Security-Policy, to owners only.
- Reason: no new bindings, real model behaviour on the customer's own history, and the same
  report format the team already reads.

## 2026-11-29: The repository is the framework; products live elsewhere in time

- Context: the owner wants a fixed foundation with each idea built on top of it, not a
  repository that carries specific products.
- Choice: the three products were removed (they remain in git history at `6239272` as worked
  examples). The kit is tested through `packages/kit-tests`, a test-only product that
  exercises every kit feature and is never deployed or registered with the hub. New products
  are scaffolded into `products/` as before.
- Reason: the kit stays fully tested end to end without depending on any product idea.

## 2026-11-29: At most three Workers-runtime test files per package

- Context: with a fourth runtime test file in `packages/kit-tests`, the Workers Vitest pool
  crashed at start-up ("WebSocket protocol error ... Message is too large") whatever the file
  contained; any three files passed, alone or in parallel.
- Choice: runtime tests are grouped by area into at most three files (`accounts`, `billing`,
  `flows`). Revisit when `@cloudflare/vitest-plugin` is upgraded.
- Reason: a reliable suite now; the cause is in the test pool, not in the code under test.

## 2026-11-30: One repository per project; products register with one shared hub

- Context: the owner wants to clone the framework once per product idea, and all products
  share one Paystack and one Stripe account (Paystack takes a single webhook URL per mode), so
  exactly one hub can be live.
- Choice: the hub's product list moved into its own D1 (`products`), filled by
  `pnpm admin hub:register` from each product's repository through the token-gated admin
  routes, validated with `ProductConfigSchema` and `BillingConfigSchema`. The hub is deployed
  from one designated repository (`DEPLOY_HUB=true` there only); adding a product needs no hub
  deploy. Each product's event secret is still a hub Worker secret
  (`EVENT_SECRET_<SLUG>`), set with Wrangler from any clone.
- Alternatives rejected: a hub per project (needs separate payment accounts and names), and
  publishing the kit as packages (changes how products build and deploy).
- Reason: projects stay independent clones while payments keep one webhook endpoint.

## 2026-11-30: Repo checks are never cached

- Context: Turborepo caches a task by its own package's inputs. The repo checks read the whole
  repository (products, wrangler configs, imports), so after the products were removed a
  cached pass hid two failing checks until the repo-checks package itself changed.
- Choice: `@tools/repo-checks#test` has `cache: false` in turbo.json; the checks also accept an
  empty `products/`. A full uncached run (`turbo run typecheck test build --force`) passed.
- Reason: rules that span the repository must run against the repository as it is.

## 2026-11-30: `main` is the framework branch projects clone

- Context: projects clone the framework and pull its fixes later. Until now the only branch
  was the working branch `claude/busy-goodall-ir6ngh`, so every command had to name it.
- Choice: `main` holds the released framework. Work happens on a working branch and is
  merged into `main`. The README clones `main` by name (`git clone -b main`, so it works
  whatever GitHub's default branch is) and updates with `git pull framework main`.
- Reason: a stable, short branch name for every project's `framework` remote.
