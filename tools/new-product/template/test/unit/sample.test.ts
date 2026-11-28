import path from "node:path";
import { runReplay } from "@kit/evals/node";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import scorer from "../../scorer";

describe("__SLUG__", () => {
  it("passes its replay set", async () => {
    const report = await runReplay({
      pack,
      scorer,
      productDir: path.resolve(import.meta.dirname, "../.."),
    });
    expect(report.cases.length).toBeGreaterThan(0);
    expect(report.criticalFailures).toEqual([]);
    expect(report.passed).toBe(true);
  });
});
