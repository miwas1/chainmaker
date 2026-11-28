import { defineConfig } from "vitest/config";

// The template's own tests run inside a scaffolded product, not here.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
