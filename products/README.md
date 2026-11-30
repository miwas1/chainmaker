# products/

Empty by design: this repository is the framework. Each product idea is built on it with

```bash
pnpm new-product <slug> --domain <domain>
```

which creates `products/<slug>` (config, pack, worker, client, wrangler config, tests and
fixtures) and its deploy workflow. Register it with your shared billing hub with
`pnpm admin hub:register`. Follow
`docs/new-product.md` to build it and `docs/runbook.md` to deploy it.

The kit's own tests run through a test-only product in `packages/kit-tests`, which is never
deployed.
