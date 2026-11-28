import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildRegistry, renderRegistry } from "../../../services/billing-hub/scripts/gen-registry";
import { repoRoot } from "../src/repo";

describe("billing hub registry", () => {
  it("matches every product.config.ts (run pnpm --filter billing-hub registry)", async () => {
    const file = path.join(repoRoot, "services", "billing-hub", "src", "registry.generated.ts");
    expect(readFileSync(file, "utf8")).toBe(renderRegistry(await buildRegistry()));
  });
});
