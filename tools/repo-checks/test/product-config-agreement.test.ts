import path from "node:path";
import { defineProductConfig, type ProductConfig } from "@kit/core";
import { describe, expect, it } from "vitest";
import { productDirs, readPackageName } from "../src/repo";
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
          },
        },
      }),
    ).toEqual([]);
  });

  it("reports routes for an environment that has no domain in product.config.ts", () => {
    const problems = wranglerDisagreements(config, {
      ...baseWrangler,
      env: { staging: { routes: [{ pattern: "x.example.com", custom_domain: true }] } },
    });
    expect(problems).toEqual([
      "env.staging has routes but product.config.ts has no staging domain",
    ]);
  });
});

describe("every product", () => {
  const dirs = productDirs();

  it("exists", () => {
    expect(dirs.length).toBeGreaterThan(0);
  });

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
