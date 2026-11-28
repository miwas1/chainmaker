# @tools/repo-checks

Tests that enforce the repository rules in `CLAUDE.md` and `docs/BUILD_SPEC.md` section 4:

- Each product's `wrangler.jsonc` agrees with its `product.config.ts` (single source for name
  and domains).
- `packages/*` never import from `products/*`.
- A product imports only from `@kit/*`, third-party packages and its own folder.

Later phases add: no model ID or model SDK import outside `packages/llm` (Phase 1), and no
payment key name or payment SDK import outside `services/billing-hub` (Phase 8).
