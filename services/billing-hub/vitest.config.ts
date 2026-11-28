import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: path.join(import.meta.dirname, "wrangler.jsonc") },
      miniflare: {
        bindings: {
          HUB_MIGRATIONS: migrations,
          FAKE_PROVIDER: "false",
          HUB_ADMIN_TOKEN: "admin-test-token",
          // Test-only values; real keys live in the hub's secrets.
          PAYSTACK_SECRET_KEY: "sk_test_hub_tests",
          STRIPE_SECRET_KEY: "sk_test_hub_tests",
          STRIPE_WEBHOOK_SECRET: "whsec_hub_tests",
          EVENT_SECRET_STATEMENT_RECONCILER: "event-secret-a",
          EVENT_SECRET_QUOTE_COMPARISON: "event-secret-b",
          PRODUCT_URLS: JSON.stringify({
            "statement-reconciler": "https://a.test",
            "quote-comparison": "https://b.test",
          }),
        },
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
});
