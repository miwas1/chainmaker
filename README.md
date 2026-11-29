# Product Kit

A framework for building small document-in, reviewed-draft-out AI products for businesses on
Cloudflare Workers. The kit implements the common shape once: read documents with a model,
verify every value against its source, check it against the customer's reference data in
code, let people review and correct, export, take payment. Each product idea is a small pack
plus a thin Worker on its own domain, built on top of it.

- Build a product: [docs/new-product.md](docs/new-product.md)
- Deploy it: [docs/runbook.md](docs/runbook.md)
- Brief: [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md) · Status: [docs/PROGRESS.md](docs/PROGRESS.md) · Decisions: [docs/decisions.md](docs/decisions.md)
- Working rules for Claude Code: [CLAUDE.md](CLAUDE.md)

## What is here

- `packages/*`: the kit (`@kit/core`, `llm`, `pipeline`, `server`, `ui`, `exports`, `billing`,
  `evals`, `testing`).
- `packages/kit-tests`: a test-only product the whole kit is tested through. Never deployed.
- `services/billing-hub`: the one Worker that talks to Paystack and Stripe for every product.
- `tools/*`: `new-product`, `replay`, `admin`, `deploy-check`, `smoke`, `repo-checks`.
- `products/`: empty. Each idea goes here with `pnpm new-product <slug> --domain <domain>`.

## Quick start

Requires Node 22.12+ and pnpm 12 (`corepack enable pnpm`).

```bash
pnpm install
```

```bash
pnpm check
```

```bash
pnpm --filter kit-tests dev
```

The last command serves the kit's test product at http://localhost:5173 on recorded model
answers (no keys needed). To start a real product:

```bash
pnpm new-product <slug> --domain <domain>
```
