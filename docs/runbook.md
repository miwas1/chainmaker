# Runbook: from a clean Cloudflare account to a deployed product

This takes one product (scaffolded with `pnpm new-product`, here called `order-desk`) and the billing hub from nothing
to staging and then production, on your own domain. You run every command; nothing here runs
by itself. Commands are run from the repository root unless a step says otherwise.

**Where things live.** Each product lives in its own repository, cloned from the framework
(README, "Start a new project"). One billing hub serves all of them, because they share one
Paystack and one Stripe account (Paystack takes a single webhook URL). The hub is deployed from
exactly one repository: the framework repository itself, or a clone kept for it. Steps marked
**(hub, once)** run there, the first time only; everything else runs in the product's own
repository.

Facts about Cloudflare below were checked against Cloudflare's docs on 2026-11-28. If a
dashboard path has moved, search the dashboard for the named feature.

Names used below:

| Placeholder | Example | Meaning |
| --- | --- | --- |
| `<slug>` | `order-desk` | Product folder and Worker name |
| `<env>` | `staging` or `production` | Deployed environment |
| `<domain>` | `orders.acme.ng` | Product hostname for production |
| `<staging-domain>` | `orders-staging.acme.ng` | Product hostname for staging |
| `<hub-domain>` | `billing.acme.ng` / `billing-staging.acme.ng` | Billing hub hostname per environment |

Worker names per environment are `<slug>-<env>` and `billing-hub-<env>` (Wrangler adds the
environment name). Each environment has its own database, bucket, workflow and secrets.

---

## 0. What you need

- A Cloudflare account on the **Workers Paid** plan (Email Service can send to any recipient
  only on Paid; Workflows and the size of this Worker are comfortable there).
- Your domain added to Cloudflare as a zone (Dashboard → Add a domain), with its nameservers
  switched. Custom Domains need the zone in the same account and **no existing DNS record**
  on the hostname you attach.
- Node 22 and pnpm 12 (`corepack enable pnpm`), then `pnpm install` in this repository.
- Wrangler signed in: `pnpm exec wrangler login` (or set `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`).
- Test-mode keys for Paystack and Stripe, and Anthropic and Google AI Studio keys.

```bash
pnpm exec wrangler whoami
```

Note your **account ID** from that output.

## 1. Put your names into the configuration

1. In `products/<slug>/product.config.ts`, set `domains.staging` and `domains.production` to
   your hostnames, and replace the placeholder plan names, limits and prices under `billing`.
2. In `products/<slug>/wrangler.jsonc`, under `env.staging` and `env.production`, replace
   every `example.com` hostname (route pattern, `APP_URL`, `MAIL_FROM`, `EMAIL_INTAKE_DOMAIN`)
   and `REPLACE_WITH_ACCOUNT_ID` with your account ID.
3. **(hub, once)** In the hub's repository, set the hub hostnames in
   `services/billing-hub/wrangler.jsonc` under `env.staging` and `env.production` (route
   pattern and `HUB_URL`).
4. Check everything agrees:

```bash
pnpm check
```

The repo checks fail if a product's domains and its wrangler routes disagree, or if an
environment is missing a binding.

## 2. Create the resources (once per environment)

Run these for `staging` first; repeat with `production` later.

**Product database and bucket.** From `products/<slug>`:

```bash
pnpm exec wrangler d1 create <slug>-staging
```

Copy the printed `database_id` into `env.staging.d1_databases[0].database_id` in
`products/<slug>/wrangler.jsonc`.

```bash
pnpm exec wrangler r2 bucket create <slug>-staging-files
```

**Hub database (hub, once).** In the hub's repository, from `services/billing-hub`:

```bash
pnpm exec wrangler d1 create billing-hub-staging
```

Copy its `database_id` into `env.staging.d1_databases[0].database_id` in
`services/billing-hub/wrangler.jsonc`.

**Workflows** are created when the Worker is deployed; nothing to do.

**AI Gateway** (one per product per environment). Dashboard → AI → AI Gateway → Create
Gateway, named `<slug>-staging` (the `AI_GATEWAY_ID` var already says this). New gateways
require authentication: open the gateway → Settings → Create authentication token (it is
shown once; this is `CF_AIG_TOKEN`). Then Provider Keys → Add API Key for Anthropic and for
Google AI Studio (stored keys; the product sends `LLM_GATEWAY_KEYS=stored`, so it never holds
the model keys itself).

Check that nothing is left to fill in:

```bash
pnpm deploy-check --hub --env staging
```

```bash
pnpm deploy-check --product <slug> --env staging
```

## 3. Deploy the hub, then the product

The product binds to `billing-hub-<env>`, so the hub goes first. **(hub, once)** In the hub's
repository, from `services/billing-hub`:

```bash
pnpm exec wrangler d1 migrations apply billing-hub-staging --remote --env staging
```

```bash
pnpm exec wrangler deploy --env staging
```

Product: apply its migrations from `products/<slug>`:

```bash
pnpm exec wrangler d1 migrations apply <slug>-staging --remote --env staging
```

then, from the repository root, build for the environment and deploy the build:

```bash
CLOUDFLARE_ENV=staging pnpm --filter <slug> build
```

```bash
cd products/<slug> && pnpm exec wrangler deploy
```

The build bakes the environment in (Worker `<slug>-staging`, its bindings and route); plain
`wrangler deploy` then uploads it and attaches the Custom Domain. `--dry-run` on either deploy
shows the bindings without uploading.

## 4. Secrets

Generate random values with `openssl rand -hex 32`. Setting a secret creates and deploys a new
version of the Worker. Secrets are per environment.

**Product** (from `products/<slug>`, each command prompts for the value):

```bash
pnpm exec wrangler secret put AUTH_SECRET --env staging
```

```bash
pnpm exec wrangler secret put CF_AIG_TOKEN --env staging
```

```bash
pnpm exec wrangler secret put HUB_EVENT_SECRET --env staging
```

`HUB_EVENT_SECRET` is this product's event secret: the **same value** goes on the hub as
`EVENT_SECRET_<SLUG>` (slug in capitals, dashes as underscores, for example
`EVENT_SECRET_ORDER_DESK`). If you use `LLM_TRANSPORT=direct` or
`LLM_GATEWAY_KEYS=request` instead, also set `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`.
`ADMIN_TOKEN` is optional: set it only while you need `pnpm admin plan:set`.

**Hub** (from `services/billing-hub`; test-mode keys only until you approve live mode):

```bash
pnpm exec wrangler secret put PAYSTACK_SECRET_KEY --env staging
```

```bash
pnpm exec wrangler secret put STRIPE_SECRET_KEY --env staging
```

```bash
pnpm exec wrangler secret put EVENT_SECRET_ORDER_DESK --env staging
```

`STRIPE_WEBHOOK_SECRET` comes from step 6.

## 5. Email

**Outbound (notices, invitations, password resets).** Dashboard → Compute → Email Service →
Email Sending → Onboard Domain → your product's domain. Cloudflare adds the DNS records (MX
and SPF on the `cf-bounce` subdomain, DKIM, DMARC); allow up to 24 hours. The product sends
from `MAIL_FROM` through its `send_email` binding `EMAIL`.

**Inbound intake (products whose pack declares `intake.email`).**

1. Dashboard → Compute → Email Service → Email Routing → onboard your domain.
2. Settings → Subdomains → add `in.<domain>` (this matches `EMAIL_INTAKE_DOMAIN`).
3. In the product, an owner opens Settings → Email intake, enters the allowed senders and
   saves. The page shows the org's address, `orders-…@in.<domain>`.
4. Email Routing → Routing Rules → Create routing rule: that address → action "Send to a
   Worker" → `<slug>-<env>`.

Catch-all rules work only on a zone's apex, so each org's intake address needs its own rule on
the subdomain (200 rules per domain). If you expect more orgs, use a separate zone just for
intake and point its catch-all at the Worker instead (docs/decisions.md, "Open: Email Routing
on an intake subdomain"). Mail fails DMARC or comes from an unlisted sender: it is rejected
with a reason and shows in the org's Recent activity.

## 6. Payments

**Webhooks (test mode first).**

- Paystack dashboard → Settings → API Keys & Webhooks → Test webhook URL:
  `https://<hub-domain>/webhooks/paystack`. (Paystack takes one URL per mode.)
- Stripe dashboard (test mode) → Developers → Webhooks → Add endpoint:
  `https://<hub-domain>/webhooks/stripe`, events `checkout.session.completed`, `invoice.paid`,
  `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`,
  `charge.refunded`. Copy its signing secret, then from `services/billing-hub`:

```bash
pnpm exec wrangler secret put STRIPE_WEBHOOK_SECRET --env staging
```

**Register the product with the hub, then create its plans at the providers.** Enable the
hub's admin routes for a few minutes with a random token (from `services/billing-hub` in any
repository: it only sets a secret on the deployed hub):

```bash
pnpm exec wrangler secret put HUB_ADMIN_TOKEN --env staging
```

From the product's repository, register its domains and plans (run it again whenever you
change them):

```bash
HUB_ADMIN_TOKEN=<the same value> pnpm admin hub:register --product <slug> --hub-url https://<hub-domain>
```

```bash
HUB_ADMIN_TOKEN=<the same value> pnpm admin billing:sync --product <slug> --env test --hub-url https://<hub-domain>
```

Check what the hub knows, then turn the admin routes off again:

```bash
HUB_ADMIN_TOKEN=<the same value> pnpm admin hub:products --hub-url https://<hub-domain>
```

```bash
pnpm exec wrangler secret delete HUB_ADMIN_TOKEN --env staging
```

**First real test-mode subscription per provider.** Run the smoke test (step 7) once with a
NGN plan (Paystack) and once with a USD plan (Stripe), then trigger a renewal from the
provider's test tools and confirm the product's Billing page shows the new period. The
Paystack adapter's response fields and webhook signature were written from Paystack's SDK
because its docs site refused automated reads; this run is where they are confirmed. If a
webhook is rejected, `pnpm admin events:undelivered` and the hub logs say why.

**Live mode** (only with the owner's go-ahead): production hub with live keys, live webhook
URLs (`https://<production hub-domain>/webhooks/...`) in both dashboards, then
`pnpm admin billing:sync --product <slug> --env live --confirm-live --hub-url https://<production hub-domain>`.

## 7. Smoke test on staging

```bash
pnpm smoke --product <slug> --url https://<staging-domain> --pay manual
```

It signs up a new user and org, imports reference data, uploads one of the product's
synthetic fixture cases, waits for review, approves, exports and downloads, then starts a
test-mode checkout and prints the link. Pay with the provider's test card (Stripe:
`4242 4242 4242 4242`, any future date, any CVC; Paystack: use the test card shown in its
dashboard docs), and the script waits until the plan is active. It calls the models once
(a few cents).

## 8. Production

Repeat steps 2–7 with `production` in place of `staging` (database `<slug>-production`,
bucket `<slug>-production-files`, gateway `<slug>-production`, hub `billing-hub-production`,
live webhook URLs only after the go-ahead). Production has `workers_dev: false` and
`preview_urls: false`: it answers only on `<domain>`.

## 9. Deploys from GitHub (optional)

Each product's repository has `.github/workflows/deploy-<slug>.yml`; every repository also
carries the hub's `deploy-billing-hub.yml`. They do nothing until you enable them:

1. Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers"
   template, scoped to your account; add D1 Edit so migrations can run.
2. GitHub → Settings → Environments: create `staging` and `production`; on `production` add
   required reviewers (that is the manual approval). Add secrets `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID` to both.
3. GitHub → Settings → Variables: `DEPLOY_ENABLED` = `true` in each product's repository, and
   `DEPLOY_HUB` = `true` in the hub's repository **only**. A second repository deploying the
   hub would replace the live one.

Pushes to `main` that touch a product (or the kit) deploy it to staging. Production deploys
from Actions → the workflow → Run workflow → `production`, after the reviewers approve.
Adding a product needs no hub deploy: products register themselves (step 6). Every deploy
runs `pnpm check` and `pnpm deploy-check` first.

## 10. Adding another product

Clone the framework into a new repository (README, "Start a new project"), then:

```bash
pnpm new-product <slug> --domain <domain>
```

It creates the product and its deploy workflow. Follow docs/new-product.md to build it, then
steps 1–8 here, skipping the **(hub, once)** parts: the hub is already running. Registering
the product (step 6) is what makes the hub know it.

## 11. Rollback

```bash
cd products/<slug> && pnpm exec wrangler deployments list --env production
```

```bash
cd products/<slug> && pnpm exec wrangler rollback <version-id> --env production
```

Without a version ID, rollback returns to the version before the latest. Rollback does not
undo database migrations: migrations here only add tables and columns, so older code keeps
working; fix forward with a new migration if a change must be undone. The hub rolls back the
same way from `services/billing-hub`.

## 12. Rotating keys

- `AUTH_SECRET`: `wrangler secret put AUTH_SECRET --env <env>`. Everyone is signed out.
- Model keys: replace them under the gateway's Provider Keys; `CF_AIG_TOKEN`: create a new
  gateway token, put it, then delete the old one.
- Payment keys: create the new key in the provider dashboard, put it on the hub, then revoke
  the old one. Stripe webhook secret: roll it in the dashboard (Stripe signs with both during
  the roll; the hub accepts any valid `v1`), then put the new value.
- Event secrets: put the new value as `EVENT_SECRET_<SLUG>` on the hub and immediately as
  `HUB_EVENT_SECRET` on the product. Deliveries that fail in between are retried.
- `ADMIN_TOKEN` and `HUB_ADMIN_TOKEN`: delete them when not in use.

## 13. Reading logs

```bash
pnpm exec wrangler tail <slug>-production --format json
```

Or Dashboard → Workers & Pages → the Worker → Observability (Workers Logs are on in every
config). Logs are structured JSON with org, run and event IDs only, never document contents,
extracted values or addresses. Useful events: `run.failed`, `email.rejected` (with a reason),
`billing.event_applied`, `billing.event_rejected`, `billing.reconciled`, and on the hub
`webhook.rejected`, `event.delivery_failed`, `event.parked`. The org's own audit trail is in
the product under Settings → Recent activity.

```bash
HUB_ADMIN_TOKEN=<token> pnpm admin events:undelivered --hub-url https://<hub-domain>
```

lists events the hub could not deliver (while `HUB_ADMIN_TOKEN` is set on the hub).

## 14. When a provider is down

**A model provider.** Each tier falls back to the other provider automatically. If both fail,
the run is marked failed with "The AI models were unavailable"; reviewers press Retry later.
Check the gateway's logs and the providers' status pages. To move a tier to another model
without changing code, set `LLM_TIER_OVERRIDES` (JSON of tier to `provider:model`) as a var
and redeploy.

**A payment provider.** Customers cannot start checkouts, but nobody loses access: paid plans
run to their period end and failed renewals get the grace period. Providers retry webhooks
(Stripe for up to three days), the hub retries deliveries, and the daily job reconciles every
subscription with the provider once it is back. To keep a customer going meanwhile:

```bash
ADMIN_TOKEN=<token> pnpm admin plan:set --product <slug> --env production --org <org id> --plan <key> --until 2027-01-31 --note "provider outage"
```

**The hub itself.** Products keep working (billing pages show an error); events wait at the
providers and are delivered when the hub is back. Roll the hub back (step 11) if a deploy
caused it.
