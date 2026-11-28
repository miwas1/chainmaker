/**
 * pnpm deploy-check --product <slug> --env <dev|staging|production>
 * pnpm deploy-check --hub --env <dev|staging|production>
 *
 * Exits non-zero when the target environment still holds placeholders. Deploy workflows run it
 * before migrating or deploying.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { checkDomains, checkWranglerEnv } from "./check";

const root = path.resolve(import.meta.dirname, "../../..");
const { values } = parseArgs({
  options: { product: { type: "string" }, hub: { type: "boolean" }, env: { type: "string" } },
});
if (!values.env || (!values.product && !values.hub)) {
  console.log("Usage: pnpm deploy-check (--product <slug> | --hub) --env <dev|staging|production>");
  process.exit(1);
}
const dir = values.hub
  ? path.join(root, "services", "billing-hub")
  : path.join(root, "products", values.product ?? "");
const problems = checkWranglerEnv(
  readFileSync(path.join(dir, "wrangler.jsonc"), "utf8"),
  values.env,
);
if (!values.hub) {
  const config = (await import(pathToFileURL(path.join(dir, "product.config.ts")).href))
    .default as { domains: { staging?: string; production?: string } };
  problems.push(...checkDomains(config.domains, values.env));
}
if (problems.length > 0) {
  console.error(
    `Not ready to deploy ${values.hub ? "billing-hub" : values.product} to ${values.env} (docs/runbook.md):`,
  );
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`${values.hub ? "billing-hub" : values.product} is ready for ${values.env}.`);
