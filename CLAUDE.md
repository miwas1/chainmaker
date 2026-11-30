# Product Kit

Monorepo for building document-in, reviewed-draft-out AI products on Cloudflare Workers.
It is a development framework, not a shared platform: each product deploys on its own
domain with its own Worker, database and bucket. Products share code and one billing hub.
Full brief: docs/BUILD_SPEC.md. Status: docs/PROGRESS.md. Decisions: docs/decisions.md.
Deploying: docs/runbook.md. New products: docs/new-product.md.

## Commands
- pnpm check                        lint + typecheck + test (must pass before every commit)
- pnpm --filter <product> dev       run one product locally
- pnpm replay --product <slug>      run replay tests for a product
- pnpm new-product <slug> --domain <domain>   scaffold a product (docs/new-product.md)
- pnpm admin <command>              hub:register, plan:set, billing:sync, undelivered events
- pnpm deploy-check (--product <slug> | --hub) --env <env>   refuse placeholders before a deploy
- pnpm smoke --product <slug> --url <base>   end-to-end smoke test (docs/runbook.md)

## Layout
- packages/*   shared kit (@kit/core, llm, pipeline, server, ui, exports, billing, evals, testing)
- packages/kit-tests   test-only product the kit is tested through (never deployed)
- products/*   empty: one folder per product idea, created with pnpm new-product (one idea per cloned repository)
- services/billing-hub   the only Worker that talks to Paystack and Stripe
- tools/*      CLIs

## Rules
- Read current vendor docs before using any library or Cloudflare feature. Do not code from memory.
- Never deploy, create cloud resources or make paid API calls without the user's go-ahead.
- No secrets and no real customer data in the repo.
- packages/* never import from products/*.
- Only packages/llm may import a model SDK or contain a model ID.
- Only the data layer in packages/server may touch D1 or R2. Every query is org-scoped.
- Products are independent. No product imports from, calls or reads the data of another.
- Only services/billing-hub may hold payment keys or call Paystack or Stripe. Test mode until told otherwise.
- Never grant paid access from a browser redirect alone. Confirm with the provider through the hub.
- An unpaid org becomes read-only. It can always view and export its own data.
- Money is integer minor units plus an ISO currency. No floats.
- Arithmetic, totals, unit conversion and comparisons are code, never model output.
- Every extracted value carries a source. Missing or unverified sources are flagged.
- A wrong value with no flag is the worst bug. Add a replay case for every one found.
- Add kit features only when a product needs them. Mark new kit APIs @provisional.
- Tests run offline using recorded model responses. LIVE_LLM=1 is opt-in.
- Log IDs, not contents. Never log document text, extracted values, prompts or secrets.
- Work one phase at a time. Stop and report at the end of each phase.

## Toolchain notes
- pnpm 12 (see "packageManager"). Install it with `corepack enable pnpm` or pnpm's standalone
  installer. Letting an older global pnpm auto-switch to 12 can leave a non-executable pnpm
  binary that makes Turborepo fail with "Exec format error" (docs/decisions.md, 2026-11-28).
- Shared TypeScript configs at the root: tsconfig.worker.json (Worker code and runtime tests),
  tsconfig.client.json (browser code), tsconfig.node.json (Vite/Vitest configs and tools).
- Runtime tests use @cloudflare/vitest-plugin (renamed from @cloudflare/vitest-pool-workers).
- Cloudflare docs pages are available as Markdown by appending `index.md` to the page URL.
- Repo rules are enforced by tests in tools/repo-checks.
