import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scaffoldProduct, stagingDomainFor, titleCase, validateOptions } from "../src/scaffold";

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "new-product-"));
  mkdirSync(path.join(root, "products/existing"), { recursive: true });
  writeFileSync(
    path.join(root, "products/existing/wrangler.jsonc"),
    '{ "compatibility_date": "2026-11-01" }',
  );
  return root;
}

describe("validateOptions", () => {
  it("accepts a normal slug and domain", () => {
    expect(validateOptions({ slug: "demo-product", domain: "demo.example" })).toEqual([]);
  });

  it("rejects bad slugs, domains and names", () => {
    expect(validateOptions({ slug: "Demo_Product", domain: "demo.example" })).toHaveLength(1);
    expect(validateOptions({ slug: "a", domain: "demo.example" })).toHaveLength(1);
    expect(validateOptions({ slug: "billing-hub", domain: "demo.example" })).toHaveLength(1);
    expect(validateOptions({ slug: "demo", domain: "https://demo.example/" })).toHaveLength(1);
    expect(validateOptions({ slug: "demo", domain: "localhost" })).toHaveLength(1);
    expect(
      validateOptions({ slug: "demo", domain: "demo.example", name: 'Say "hi"' }),
    ).toHaveLength(1);
  });
});

describe("scaffoldProduct", () => {
  it("fills every placeholder and keeps the existing compatibility date", () => {
    const root = tempRoot();
    const { productDir, files } = scaffoldProduct({
      root,
      slug: "demo-product",
      domain: "demo.example",
    });
    expect(files).toContain("product.config.ts");
    expect(files).toContain("wrangler.jsonc");
    expect(files).toContain("test/unit/sample.test.ts");
    for (const file of files) {
      expect(readFileSync(path.join(productDir, file), "utf8"), file).not.toMatch(
        /__(SLUG|NAME|DOMAIN|DATE)__/,
      );
    }
    const wrangler = readFileSync(path.join(productDir, "wrangler.jsonc"), "utf8");
    expect(wrangler).toContain('"name": "demo-product"');
    expect(wrangler).toContain('"compatibility_date": "2026-11-01"');
    expect(wrangler).toContain('{ "pattern": "demo.example", "custom_domain": true }');
    expect(readFileSync(path.join(productDir, "product.config.ts"), "utf8")).toContain(
      'name: "Demo Product"',
    );
  });

  it("refuses to overwrite an existing product", () => {
    expect(() =>
      scaffoldProduct({ root: tempRoot(), slug: "existing", domain: "x.example" }),
    ).toThrow(/already exists/);
  });

  it("derives a staging hostname on the same zone", () => {
    expect(stagingDomainFor("orders.example.com")).toBe("orders-staging.example.com");
    expect(stagingDomainFor("demo.example")).toBe("staging.demo.example");
  });

  it("title-cases slugs", () => {
    expect(titleCase("email-order-desk")).toBe("Email Order Desk");
  });
});
