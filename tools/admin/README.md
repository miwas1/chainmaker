# tools/admin

```bash
pnpm admin --help
```

Operator commands for billing (docs/BUILD_SPEC.md, section 13): set a plan by hand after a
bank transfer, create the plans at Paystack and Stripe, and list or retry billing events the
hub could not deliver. Each command is one request to a product's `/api/admin/*` route
(`ADMIN_TOKEN`) or the hub's `/admin/*` route (`HUB_ADMIN_TOKEN`). Those routes exist only
while the token secret is set. `billing:sync --env live` refuses to run without
`--confirm-live`, and needs the owner's go-ahead.
