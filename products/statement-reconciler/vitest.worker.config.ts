import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Integration tests inside the Workers runtime, with recorded model responses.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      main: "./test/worker/entry.ts",
      miniflare: {
        bindings: {
          AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
          AUTH_RATE_LIMIT: "off",
          // The upload-to-export tests use the localhost development sign-in.
          DEV_AUTH: "true",
          APP_URL: "https://app.test",
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "../../packages/server/migrations"),
          ),
        },
      },
    })),
  ],
  test: {
    include: ["test/worker/**/*.test.ts"],
    setupFiles: ["./test/worker/apply-migrations.ts"],
    testTimeout: 60_000,
  },
});
