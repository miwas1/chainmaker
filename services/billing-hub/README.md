# services/billing-hub

The one Worker that holds the Paystack and Stripe keys, receives every provider webhook and
forwards each event, signed, to the product it belongs to (docs/BUILD_SPEC.md, section 13).
No payment keys or payment SDKs may appear anywhere else in the repo (a repo check enforces it).

- Public routes: `POST /webhooks/paystack`, `POST /webhooks/stripe`.
- Internal API: named entrypoint `BillingApi`, called by products over a service binding whose
  `props.product` identifies the caller.
- `src/registry.generated.ts`: products, domains and plans, generated from every
  `products/*/product.config.ts` with `pnpm --filter billing-hub registry`.
- Local development: `pnpm --filter billing-hub db:migrate`, then `pnpm --filter billing-hub dev`
  (port 8787, fake provider; product URLs in `wrangler.jsonc` vars, event secrets in
  `.dev.vars`, see `.dev.vars.example`).
- Operator commands: `pnpm admin --help` (needs `HUB_ADMIN_TOKEN`, which enables `/admin/*`).
