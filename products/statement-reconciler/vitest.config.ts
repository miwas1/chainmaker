import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit tests in Node: pack checks, replay cases, manifest behaviour.
export default defineConfig({
  plugins: [react()],
  test: { include: ["test/unit/**/*.test.ts", "test/unit/**/*.test.tsx"] },
});
