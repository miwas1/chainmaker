# Product Kit

A monorepo for building small document-in, reviewed-draft-out AI products for businesses on
Cloudflare Workers. Shared kit packages implement the common shape once (extract, verify
sources, check against reference data, review, export); each product is a small pack plus a
thin Worker on its own domain.

- Brief: [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md)
- Status: [docs/PROGRESS.md](docs/PROGRESS.md)
- Decisions: [docs/decisions.md](docs/decisions.md)
- Working rules for Claude Code: [CLAUDE.md](CLAUDE.md)

## Quick start

Requires Node 22.12+ and pnpm 12 (`corepack enable pnpm`).

```bash
pnpm install
```

```bash
pnpm check
```

```bash
pnpm --filter _example dev
```

The last command serves the placeholder product at http://localhost:5173 with
`GET /api/health`.
