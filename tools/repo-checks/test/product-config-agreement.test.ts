import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { defineProductConfig, type ProductConfig } from "@kit/core";
import { describe, expect, it } from "vitest";
import { productDirs, readPackageName, repoRoot } from "../src/repo";
import { readWranglerConfig, type WranglerConfig, wranglerDisagreements } from "../src/wrangler";

const baseWrangler: WranglerConfig = {
  name: "demo",
  main: "./worker.ts",
  compatibility_date: "2026-11-28",
  assets: {
    binding: "ASSETS",
    not_found_handling: "single-page-application",
    run_worker_first: ["/api/*"],
  },
};

/** The bindings every named environment must repeat. */
const envBindings = {
  d1_databases: [{ binding: "DB" }],
  r2_buckets: [{ binding: "FILES" }],
  workflows: [{ binding: "RUN_WORKFLOW" }],
};

describe("wranglerDisagreements", () => {
  const config = defineProductConfig({ slug: "demo", name: "Demo", signup: "open" });

  it("accepts a matching config", () => {
    expect(wranglerDisagreements(config, baseWrangler)).toEqual([]);
  });

  it("reports a name that differs from the slug", () => {
    expect(wranglerDisagreements(config, { ...baseWrangler, name: "other" })).toEqual([
      'name is "other" but product.config.ts slug is "demo"',
    ]);
  });

  it("requires a custom domain route and workers_dev off when a production domain is set", () => {
    const withDomain = defineProductConfig({
      slug: "demo",
      name: "Demo",
      signup: "open",
      domains: { production: "demo.example.com" },
    });
    expect(wranglerDisagreements(withDomain, baseWrangler)).toHaveLength(2);
    expect(
      wranglerDisagreements(withDomain, {
        ...baseWrangler,
        env: {
          production: {
            routes: [{ pattern: "demo.example.com", custom_domain: true }],
            workers_dev: false,
            ...envBindings,
          },
        },
      }),
    ).toEqual([]);
  });

  it("requires every environment to repeat its bindings and bind the hub of the same environment", () => {
    const billed = defineProductConfig({
      slug: "demo",
      name: "Demo",
      signup: "open",
      billing: {
        trial: { days: 14, limits: {} },
        graceDays: 7,
        plans: [
          {
            key: "basic",
            name: "Basic",
            interval: "monthly",
            limits: {},
            prices: [{ currency: "USD", amountMinor: 100, provider: "stripe" }],
          },
        ],
      },
    });
    const billing = (service: string) => ({
      services: [
        { binding: "BILLING", service, entrypoint: "BillingApi", props: { product: "demo" } },
      ],
    });
    const problems = wranglerDisagreements(billed, {
      ...baseWrangler,
      ...billing("billing-hub"),
      env: {
        dev: { ...billing("billing-hub") },
        staging: { ...envBindings, ...billing("billing-hub-staging") },
      },
    });
    expect(problems).toEqual([
      "env.dev needs its own DB binding (d1_databases)",
      "env.dev needs its own FILES binding (r2_buckets)",
      "env.dev needs its own RUN_WORKFLOW binding (workflows)",
      'env.dev\'s BILLING binding must target "billing-hub-dev", not "billing-hub"',
    ]);
  });

  it("reports routes for an environment that has no domain in product.config.ts", () => {
    const problems = wranglerDisagreements(config, {
      ...baseWrangler,
      env: {
        staging: { routes: [{ pattern: "x.example.com", custom_domain: true }], ...envBindings },
      },
    });
    expect(problems).toEqual([
      "env.staging has routes but product.config.ts has no staging domain",
    ]);
  });
});

describe("products/", () => {
  it("holds only product folders (empty until the first pnpm new-product)", () => {
    const dir = path.join(repoRoot, "products");
    const stray = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !existsSync(path.join(dir, e.name, "package.json")))
      .map((e) => e.name);
    expect(stray).toEqual([]);
  });
});

describe.runIf(productDirs().length > 0)("every product", () => {
  const dirs = productDirs();

  for (const dir of dirs) {
    const folder = path.basename(dir);

    it(`${folder}: package name matches its folder`, () => {
      expect(readPackageName(dir)).toBe(folder);
    });

    it(`${folder}: wrangler.jsonc agrees with product.config.ts`, async () => {
      const mod = (await import(path.join(dir, "product.config.ts"))) as { default: ProductConfig };
      const wrangler = readWranglerConfig(path.join(dir, "wrangler.jsonc"));
      expect(wranglerDisagreements(mod.default, wrangler)).toEqual([]);
    });
  }
});
