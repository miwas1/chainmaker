# Progress

Updated at the end of every phase. Phases are defined in `docs/BUILD_SPEC.md`, section 14.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository and tooling | Done (2026-11-28) |
| 1 | Model layer (`@kit/llm`) | Done (2026-11-28), live smoke test waiting for keys |
| 2 | Walking skeleton with product 1 (statement reconciler) | Not started |
| 3 | Replay tests | Not started |
| 4 | Dynamic UI | Not started |
| 5 | Accounts, isolation, metering | Not started |
| 6 | Product 2 (quote comparison), then consolidate | Not started |
| 7 | Email intake and product 3 (email-to-order desk) | Not started |
| 8 | Payments | Not started |
| 9 | Ready to deploy | Not started |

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
