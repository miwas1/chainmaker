import { defineConfig } from "vitest/config";

// Browser test: real dev server (Vite + Workers runtime) driven by Playwright.
export default defineConfig({
  test: { include: ["test/browser/**/*.test.ts"], testTimeout: 180_000, hookTimeout: 180_000 },
});
