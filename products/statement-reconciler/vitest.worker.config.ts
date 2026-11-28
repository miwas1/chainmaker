import { kitWorkerTestConfig } from "@kit/testing/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig(await kitWorkerTestConfig({ productDir: import.meta.dirname }));
