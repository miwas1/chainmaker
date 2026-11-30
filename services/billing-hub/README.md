# services/billing-hub

The one Worker that holds the Paystack and Stripe keys, receives every provider webhook and
forwards each event, signed, to the product it belongs to (docs/BUILD_SPEC.md, section 13).
No payment keys or payment SDKs may appear anywhere else in the repo (a repo check enforces it).

- Public routes: `POST /webhooks/paystack`, `POST /webhooks/stripe`.
- Internal API: named entrypoint `BillingApi`, called by products over a service binding whose
  `props.product` identifies the caller.
- One hub serves every product, from every project repository. Products register themselves
  (`pnpm admin hub:register --product <slug>`, run in the product's repository): the hub keeps
  their slug, domains and plans in its own database. Deploy the hub from exactly one
  repository (set `DEPLOY_HUB=true` there only).
- Local development: `pnpm --filter billing-hub db:migrate`, then `pnpm --filter billing-hub dev`
  (port 8787, fake provider; product URLs in `wrangler.jsonc` vars, event secrets and
  `HUB_ADMIN_TOKEN` in `.dev.vars`, see `.dev.vars.example`), then register your local product
  with `pnpm admin hub:register --product <slug>`.
- Operator commands: `pnpm admin --help` (needs `HUB_ADMIN_TOKEN`, which enables `/admin/*`).
