# Progress

Updated at the end of every phase. Phases are defined in `docs/BUILD_SPEC.md`, section 14.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository and tooling | Done (2026-11-28) |
| 1 | Model layer (`@kit/llm`) | Not started |
| 2 | Walking skeleton with product 1 (statement reconciler) | Not started |
| 3 | Replay tests | Not started |
| 4 | Dynamic UI | Not started |
| 5 | Accounts, isolation, metering | Not started |
| 6 | Product 2 (quote comparison), then consolidate | Not started |
| 7 | Email intake and product 3 (email-to-order desk) | Not started |
| 8 | Payments | Not started |
| 9 | Ready to deploy | Not started |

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
