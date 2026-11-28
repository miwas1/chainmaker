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
