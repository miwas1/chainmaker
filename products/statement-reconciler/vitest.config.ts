import { defineConfig } from "vitest/config";

// Unit tests in Node: pack checks and replay cases.
export default defineConfig({
  test: { include: ["test/unit/**/*.test.ts"], passWithNoTests: true },
});
