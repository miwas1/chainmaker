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

## Start a new project

Every product idea gets its own repository, cloned from this framework. Each deploys on its
own (own domain, Worker, database and bucket).

Once per computer: install Node 22.12+ and pnpm 12 (`corepack enable pnpm`).

Then, for each project (here `invoice-checker`):

```bash
git clone -b claude/busy-goodall-ir6ngh https://github.com/miwas1/chainmaker.git invoice-checker
```

```bash
cd invoice-checker
```

```bash
git remote rename origin framework
```

Create an empty repository for the project on GitHub, then:

```bash
git remote add origin https://github.com/<you>/invoice-checker.git
```

```bash
pnpm install
```

```bash
pnpm new-product invoice-checker --domain invoices.yourdomain.com
```

```bash
pnpm --filter invoice-checker dev
```

```bash
git add -A && git commit -m "Start invoice-checker" && git push -u origin HEAD:main
```

Build it with [docs/new-product.md](docs/new-product.md) and deploy it with
[docs/runbook.md](docs/runbook.md). To bring framework fixes into a project later:

```bash
git pull framework claude/busy-goodall-ir6ngh
```

Keep product code in `products/<slug>` and leave `packages/` alone, so those updates merge
cleanly.

**Payments.** All projects share one billing hub (one Paystack and one Stripe account). It is
deployed from exactly one repository (this one, or a clone you keep for it; set `DEPLOY_HUB`
there only), and each project registers itself with
`pnpm admin hub:register --product <slug>`. See [docs/runbook.md](docs/runbook.md).

## Try the framework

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
answers (no keys needed).
