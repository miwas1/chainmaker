/**
 * pnpm new-product <slug> --domain <domain> [--name "Display Name"] [--skip-install]
 *
 * Scaffolds products/<slug> from tools/new-product/template, links it into the workspace and
 * records its sample replay case. Creates no cloud resources.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { scaffoldProduct } from "./scaffold";

const usage =
  'Usage: pnpm new-product <slug> --domain <domain> [--name "Display Name"] [--skip-install]';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    domain: { type: "string" },
    name: { type: "string" },
    "skip-install": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help || positionals.length !== 1 || !values.domain) {
  console.log(usage);
  process.exit(values.help ? 0 : 1);
}

const root = path.resolve(import.meta.dirname, "../../..");
const slug = positionals[0] as string;

let productDir: string;
try {
  ({ productDir } = scaffoldProduct({ root, slug, domain: values.domain, name: values.name }));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
console.log(`Created products/${slug}`);

// The product's deploy workflow, from the same template as the others.
const workflow = readFileSync(path.join(import.meta.dirname, "../workflow.yml"), "utf8").replace(
  /__SLUG__/g,
  slug,
);
writeFileSync(path.join(root, ".github", "workflows", `deploy-${slug}.yml`), workflow);
console.log(`Created .github/workflows/deploy-${slug}.yml`);

function run(command: string, args: string[]) {
  console.log(`> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(
      `"${command} ${args.join(" ")}" failed. Fix the problem, then run it again from the repo root.`,
    );
    process.exit(result.status ?? 1);
  }
}

if (!values["skip-install"]) {
  run("pnpm", ["install"]);
  run("pnpm", ["--filter", slug, "fixtures"]);
}

console.log(`
Next steps (see docs/new-product.md):
  pnpm --filter ${slug} test      sample replay case and worker smoke test
  pnpm --filter ${slug} dev       run it locally at http://localhost:5173
Then replace the sample schemas, prompt, checks, UI manifest and fixtures in ${path.relative(root, productDir)},
and the placeholder plan and prices under billing in product.config.ts. When the plans are set,
register the product with your shared billing hub (docs/runbook.md):
  pnpm admin hub:register --product ${slug} --hub-url <hub URL>`);
