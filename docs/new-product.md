# From a product brief to a running product

This guide takes a one-paragraph product brief to a product that runs locally, passes its replay
set and is ready for review. It is written for a fresh Claude Code session. Follow the steps in
order and stop at each checkpoint until it passes.

Read first: `CLAUDE.md` (the rules), `docs/BUILD_SPEC.md` sections 5–11 (how packs, sources,
checks and the UI manifest work) and `packages/kit-tests`, the kit's own test product: a small
order desk that uses every kit feature (PDF and email intake, two reference sets, `ctx.match`,
learning, `revise`, billing, replay sets) with tests for each.

Three full products were built on the kit and then removed so this repository stays the
framework (statement reconciler, quote comparison, email-to-order desk). They are complete
worked examples and can be read from git history:

```bash
git show 6239272:products/quote-comparison/checks.ts
```

```bash
git ls-tree -r --name-only 6239272 products/
```

## 0. What you need

- Node 22 and pnpm 12 (`corepack enable pnpm`). Run `pnpm install` at the repo root.
- No API keys. Everything below runs offline on recorded model answers. Live model calls, cloud
  resources and deploys need the user's go-ahead (see step 9).

## 1. Turn the brief into a design (write it down before coding)

Answer these in a short note to the user. Most mistakes come from skipping this step.

| Question | Becomes |
| --- | --- |
| What does the customer upload? One file or many? Which formats? | `inputs` in `definition.ts` |
| What does the model read from each file? Which values are critical (amounts, quantities, units, dates)? | extraction schemas in `schemas.ts` (`sourced`, `sourcedRecord`, `critical: true`) |
| What reference data does the customer already have (ledger, catalog, price list, rates)? | `reference` in `definition.ts` |
| What is one reviewed result row? What kinds of row are there? | `LineSchema`/item schema, `result.kinds` in `pack.ts` |
| Which comparisons, totals and conversions decide the answer? | `checks.ts`. Always code, never model output |
| What can go wrong that a reviewer must see? | flag codes raised in `checks.ts` |
| What file does the customer take away? | `exports` in `pack.ts` |
| What does the review screen show? | `ui.ts` (`defineUi`) |

Rules that shape the design:

- The model only reads. It returns values exactly as printed, each with a quote. Parsing,
  arithmetic, unit and currency conversion, matching and comparisons happen in code
  (`parseAmount`, `parseDate`, `parseUnit`, `toPrecise`, `normalizeKey`, `normalizeName`; see the kit reference at the end).
- Every extracted value carries a source. Anything missing, unverified or ambiguous raises a flag.
  A wrong value with no flag is the worst bug.
- Money is integer minor units plus a currency (`Money`), or micro-units (`PreciseMoney`) for
  unit prices that need more than two decimals. No floats.

## 2. Scaffold

```bash
pnpm new-product <slug> --domain <domain> --name "Display Name"
```

- `<slug>`: lowercase, dashes, 3–40 characters, e.g. `order-desk`. It names the Worker, D1
  database and R2 bucket.
- `<domain>`: the production hostname, e.g. `orders.example.com`. Used in `product.config.ts`
  and the production route in `wrangler.jsonc`. Nothing is created in Cloudflare.

The command copies `tools/new-product/template` to `products/<slug>`, runs `pnpm install` and
records the sample replay case.

Checkpoint: both of these pass without edits.

```bash
pnpm --filter <slug> test
```

```bash
pnpm --filter <slug> typecheck
```

## 3. What the scaffold contains

| File | Change it? | What it is |
| --- | --- | --- |
| `product.config.ts` | yes | slug, name, domains, signup mode, marketing copy for the home page |
| `schemas.ts` | yes | extraction schemas, reference row schema, item schema, summary schema |
| `prompts/*.ts` | yes | one short prompt per input kind (versioned with the pack) |
| `definition.ts` | yes | `inputs` and `reference` |
| `checks.ts` | yes | checks that turn extracted values into reviewed items with flags, plus `summarize` |
| `ui.ts` | yes | the UI manifest: nav, intake, runs list, review panels, reference views |
| `pack.ts` | yes | ties it together: checks, result kinds, exports |
| `scorer.ts` | yes | how replay cases are scored (which values, which flags count) |
| `scripts/generate-fixtures.ts` | yes | writes synthetic replay cases and records the scripted model answers |
| `test/unit/sample.test.ts` | extend | replay set passes the default rule |
| `test/worker/e2e.test.ts` | extend | upload → run → review → approve → export in the Workers runtime |
| `components/` | only if needed | custom React panels (`{ type: "custom", component: "<name>" }`) |
| `worker.ts`, `client.tsx`, `vite.config.ts`, `vitest*.ts`, `env.d.ts`, `tsconfig*.json`, `index.html`, `styles.css` | rarely | boilerplate shared by every product |
| `wrangler.jsonc` | names only | must agree with `product.config.ts` (enforced by `tools/repo-checks`) |

## 4. Write the pack, in this order

Work in small steps and keep `pnpm --filter <slug> typecheck` green.

1. **`schemas.ts`.** Extraction schemas use `sourced(z.string())` for single values and
   `sourcedRecord({...}, { critical, verifyFields })` for printed lines (one quote per line).
   Keep extracted values as strings exactly as printed. Item and summary schemas hold parsed,
   typed values (`MoneySchema`, `PreciseMoneySchema`, numbers, dates as ISO strings).
2. **`prompts/*.ts`.** Say what to extract and that values stay as printed. Do not ask the model
   to calculate, convert or decide. Changing a prompt means re-recording fixtures.
3. **`definition.ts`.** One entry per input kind (`accept`, `many`, `extract: { schema, prompt,
   tier }`). Reference sets declare `rowSchema`, header aliases in `columns`, a `key` and
   `importFrom`.
4. **`checks.ts`.** Each check reads `ctx.extracted.<kind>` and `ctx.reference.<set>` and returns
   item drafts: `kind`, a stable `key`, typed `data`, `sources`, `fieldSources` and `flags`. For
   every sourced value an item uses, add `flagsForSourced(value, { path, label, critical })`.
   Raise your own flags for business problems (`severity: "info" | "review" | "block"`). If a
   value cannot be parsed or matched with confidence, leave it `null` and flag it. Never guess.
   Use `ctx.reference.<set>.byNormalizedKey()` for exact lookups.
5. **`pack.ts`.** List checks, `result.kinds`, `itemSchema`, `summarySchema`, `summarize` and
   `exports` (`csv` or `xlsx`; columns default to the review table's columns; `pivot` comes from
   a `compare` panel).
6. **`ui.ts`.** Panels: `summary`, `form`, `table`, `compare`, `flags`, `custom`. Every path is
   checked against the schemas when the pack loads, so typos fail fast. Prefer built-in panels.
   Add a custom component only when none fits, register it in `client.tsx` with
   `mountProductApp({ components: { "<name>": Component } })` and keep it under `components/`.

## 4b. Optional: email intake, matching and learning

- **Email intake.** Add `intake: { email: { body: "<input>", attachments: "<input>" } }` to
  the pack. The worker already exports `email`. Owners set the sender allowlist in Settings;
  checks see the verified sender in `ctx.run.email`. Test it with `buildRawEmail` and
  `inboundEmail` from `@kit/testing` (see `packages/kit-tests/test/worker/flows.test.ts`)
  and locally with `POST http://localhost:5173/cdn-cgi/local/email?from=…&to=…` (see
  `products/email-order-desk/scripts/send-test-email.ts` at commit 6239272).
- **Matching.** When an exact lookup fails, offer candidates from
  `ctx.reference.<set>.search()` to `ctx.match()`. Only `matched` is a confident result;
  flag the rest. Script the answers for synthetic cases with `matches` in
  `recordSyntheticCases`, keyed by the query text.
- **Learning.** `learn({ item, corrections })` returns reference rows to upsert when a run is
  approved (for example a customer alias after a corrected match).
- **Derived fields.** If an editable field feeds another (SKU → pack size → quantity),
  implement `result.revise` so an edit recomputes the derived values and flags.

## 4c. Billing (on by default)

The scaffold includes a placeholder plan under `billing` in `product.config.ts` and a
`BILLING` service binding (with `props.product` set to the slug) plus a daily cron in
`wrangler.jsonc`. Replace the plan names, limits and prices (integer minor units, one price
per currency, each naming its provider) and keep the binding. After changing plans, run:

```bash
pnpm admin hub:register --product <slug>
```

That registers the product's domains and plans with your shared billing hub (with
`--hub-url` for a deployed hub and `HUB_ADMIN_TOKEN` set; see docs/runbook.md, step 6).

Trials, entitlements, the Billing page, banners, pricing on the home page, notices and the
daily job come from the kit; a product writes no billing code. Locally the hub's fake
provider takes payments (`pnpm --filter billing-hub dev`, then `pnpm admin fake:event` to
simulate renewals or failures). Product tests use `createFakeHub` and `createTestClock` from
`@kit/testing` (see `packages/kit-tests/test/worker/billing.test.ts`). Real
provider keys live only in the hub and need the user's go-ahead.

## 5. Replay cases (the product's test set)

The replay set is what proves the product works. Aim for at least 10 cases before calling the
product done, tagged so the report can be read by group:

- `clean`: nothing to review. Every value correct, no flags.
- `familiar`: common layouts with one planted problem each (one per flag code you raise).
- `unfamiliar`: layouts the prompt was not written for (different columns, descriptions only,
  pasted email text).
- `scanned`: image-only PDFs. Quotes cannot be verified, so values must come back flagged.
- `model-error`: the scripted model returns a wrong or invented value. The case passes only if
  that value is flagged.

How:

1. Write a document generator in `scripts/documents.ts` that renders a case spec into files
   (text, PDF, scanned PDF, XLSX, CSV) and returns the expected answer plus what the model should
   answer for each file. `@kit/testing/node` provides `renderTextPdf`, `renderScannedPdf`,
   `renderScanPng`, `seededRandom` and `formatAmount`. See
   `packages/kit-tests/scripts/generate-fixtures.ts`, or for a fuller generator
   `products/quote-comparison/scripts/documents.ts` at commit 6239272.
2. List the cases in `scripts/generate-fixtures.ts` and pass them to `recordSyntheticCases`. It
   writes `fixtures/cases/<id>/` and records the scripted answers into `fixtures/llm-cache/`
   through the real model-call path, so tests replay them exactly like real recordings.
3. Run it and read the report:

```bash
pnpm --filter <slug> fixtures
```

```bash
pnpm replay --product <slug>
```

The report (`products/<slug>/replay-reports/<timestamp>/report.html`, gitignored) lists every value as correct, wrong but
flagged, wrong and unflagged, abstained or missed. The default pass rule is zero wrong-unflagged
and zero missed-unflagged values.

Never put real customer documents in the repo. If the user provides real files, they go in
`fixtures/private/` (gitignored).

## 6. Tests

- `test/unit/sample.test.ts`: replay set passes. Add assertions that each planted problem raises
  its flag and that clean cases have nothing to review (see
  `packages/kit-tests/test/unit/replay.test.ts`).
- `test/worker/e2e.test.ts`: the whole flow in the Workers runtime with recorded answers. Point it
  at one of your real cases and check the export's contents.
- Every wrong value found later that was not flagged gets its own replay case.

Checkpoint:

```bash
pnpm check
```

## 7. Run it locally

```bash
pnpm --filter <slug> dev
```

Open http://localhost:5173, sign up and create an organisation. Locally, `LLM_MODE=replay`
(set in `wrangler.jsonc` vars) serves the recorded answers, so uploading a fixture file from
`fixtures/cases/*/inputs/` gives the recorded result. Files that were never recorded fail with a
clear error. To skip sign-up while developing, copy `.dev.vars.example` to
`products/<slug>/.dev.vars` and set `DEV_AUTH=true` (localhost only).

## 8. Done checklist

- [ ] `product.config.ts` has the real name, domain and marketing copy (3–5 benefits).
- [ ] Every extracted value is `sourced`; critical values are marked `critical`.
- [ ] No arithmetic, conversion or comparison depends on model output.
- [ ] Every flag code the checks raise is covered by at least one replay case.
- [ ] At least 10 replay cases, including `unfamiliar`, `scanned` and `model-error` cases.
- [ ] `pnpm replay --product <slug>` passes; `pnpm check` passes.
- [ ] The e2e test exports a file and checks its contents.
- [ ] No secrets, real customer data or logged document contents.
- [ ] `docs/PROGRESS.md` and `docs/decisions.md` updated.

## 9. Needs the user's go-ahead

Stop and ask before any of these:

- Live model calls: put keys in `products/<slug>/.dev.vars` (never committed), then
  `pnpm replay --product <slug> --live` re-runs the set against real models and records the
  answers. This costs money.
- Creating Cloudflare resources (D1, R2, AI Gateway, DNS) or deploying. See `docs/runbook.md`.
- Payments: real plans at Paystack or Stripe (`pnpm admin billing:sync --product <slug>
  --env test`), webhook URLs and keys. Payment keys exist only in `services/billing-hub`, in
  test mode until the user says otherwise.

## Kit reference

| Need | Use |
| --- | --- |
| A value with its source | `sourced`, `sourcedRecord` (`@kit/core`) |
| Flags for a sourced value | `flagsForSourced`, `fieldSources` |
| Parse printed amounts and dates | `parseAmount`, `parseDate` (report ambiguity instead of guessing) |
| Money in item schemas | `MoneySchema`, `PreciseMoneySchema` |
| Money with more than 2 decimals | `PreciseMoney`, `toPrecise`, `multiplyPrecise`, `dividePrecise`, `addPrecise` |
| Units, pack sizes ("box of 100"), quantity breaks, lead times | `parseUnit`, `normalizeUnit`, `parseQuantityList`, `parseLeadTime` |
| Lookups | `normalizeKey`, `normalizeName`, `ctx.reference.<set>.byNormalizedKey()` |
| Scorer | `defineScorer` (`@kit/evals`) |
| Synthetic cases | `recordSyntheticCases` (`@kit/evals/node`) |
| Test client | `createTestClient` (`@kit/testing`) |
| Worker test config | `kitWorkerTestConfig` (`@kit/testing/vitest`) |
| Email test messages | `buildRawEmail`, `inboundEmail` (`@kit/testing`) |
| Model-assisted matching | `ctx.match` (abstains rather than guessing) |
| How the run arrived | `ctx.run` (`upload`, `email` with the verified sender, `replay`) |
