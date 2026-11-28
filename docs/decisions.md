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
