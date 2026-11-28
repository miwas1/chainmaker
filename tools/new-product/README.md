# tools/new-product

```bash
pnpm new-product <slug> --domain <domain> [--name "Display Name"] [--skip-install]
```

Copies `template/` to `products/<slug>`, fills in the slug, name, domain and the compatibility
date the other products use, runs `pnpm install` and records the sample replay case. It creates
no cloud resources.

The template is what the first two products have in common: config, a small pack (one input
kind, one reference set, one check, a UI manifest, a CSV export), a scorer, a fixture script, a
replay test and an upload-to-export Worker test. A freshly scaffolded product typechecks, builds,
runs locally and passes its tests with no edits; CI checks this on every push (`scaffold` job).

Template files are not typechecked in place (their placeholders are only valid once filled in).
When you change the template, scaffold a throwaway product to check it, then delete it:

```bash
pnpm new-product tmp-check --domain tmp.example && pnpm --filter tmp-check typecheck && pnpm --filter tmp-check test
```

Next steps after scaffolding: `docs/new-product.md`.
