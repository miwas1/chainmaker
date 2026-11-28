import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import type { ViteUserConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest config for a product's Workers-runtime tests: the product's wrangler config, a test
 * entry that bundles recorded model responses, the kit migrations applied before each file,
 * and test-only auth settings.
 */
export async function kitWorkerTestConfig(options: {
  productDir: string;
  entry?: string;
  bindings?: Record<string, unknown>;
}): Promise<ViteUserConfig> {
  const migrations = await readD1Migrations(path.resolve(here, "../../server/migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: path.join(options.productDir, "wrangler.jsonc") },
        main: path.join(options.productDir, options.entry ?? "test/worker/entry.ts"),
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
            AUTH_RATE_LIMIT: "off",
            APP_URL: "https://app.test",
            DEV_AUTH: "true",
            HUB_EVENT_SECRET: "test-hub-event-secret",
            ADMIN_TOKEN: "test-admin-token",
            ...options.bindings,
          },
        },
      }),
    ],
    // Fixture files imported with ?inline / ?raw in runtime tests.
    assetsInclude: ["**/*.xlsx", "**/*.eml"],
    test: {
      include: ["test/worker/**/*.test.ts"],
      setupFiles: [path.join(here, "worker-setup.ts")],
      testTimeout: 60_000,
    },
  };
}
