import { describe, expect, it } from "vitest";
import { checkDomains, checkWranglerEnv } from "../src/check";

const config = (db: string, host: string) => `{
  // comment
  "name": "demo",
  "env": { "staging": { "routes": [{ "pattern": "${host}", "custom_domain": true }], "d1_databases": [{ "binding": "DB", "database_id": "${db}" }], } }
}`;

describe("deploy-check", () => {
  it("passes a filled-in environment", () => {
    expect(
      checkWranglerEnv(
        config("9f1c2b4e-1111-2222-3333-444455556666", "orders-staging.acme.ng"),
        "staging",
      ),
    ).toEqual([]);
    expect(checkDomains({ staging: "orders-staging.acme.ng" }, "staging")).toEqual([]);
  });

  it("names every placeholder and a missing environment", () => {
    expect(
      checkWranglerEnv(
        config("REPLACE_WITH_STAGING_D1_ID", "orders-staging.example.com"),
        "staging",
      ),
    ).toEqual([
      "env.staging.routes[0].pattern still holds a placeholder",
      "env.staging.d1_databases[0].database_id still holds a placeholder",
    ]);
    expect(checkWranglerEnv(config("x", "y.acme.ng"), "production")).toEqual([
      "wrangler.jsonc has no env.production",
    ]);
    expect(checkDomains({ production: "orders.example.com" }, "production")).toEqual([
      "product.config.ts domains.production is a placeholder",
    ]);
    expect(checkDomains({}, "dev")).toEqual([]);
  });
});
