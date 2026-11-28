import path from "node:path";
import { runReplay } from "@kit/evals/node";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import scorer from "../../scorer";

const productDir = path.resolve(import.meta.dirname, "../..");

describe("statement reconciler replay set (recorded model answers)", async () => {
  const report = await runReplay({ pack, scorer, productDir });

  it("has at least 12 cases, including clean and unfamiliar ones, covering every finding kind", () => {
    expect(report.cases.length).toBeGreaterThanOrEqual(12);
    expect(report.cases.filter((c) => c.tags.includes("unfamiliar")).length).toBeGreaterThanOrEqual(
      3,
    );
    expect(report.cases.filter((c) => c.tags.includes("clean")).length).toBeGreaterThanOrEqual(1);
    const kinds = new Set(report.cases.flatMap((c) => c.values.map((v) => v.kind)));
    for (const kind of pack.result.kinds) expect(kinds).toContain(kind);
  });

  it("passes the default rule: no wrong or missed value without a flag", () => {
    expect(report.criticalFailures).toEqual([]);
    expect(
      report.cases
        .filter((c) => !c.passed)
        .map((c) => `${c.id}: ${c.failures.join(", ")} ${c.error ?? ""}`),
    ).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("flags every mistake the scripted model makes", () => {
    for (const c of report.cases.filter((x) => x.tags.includes("model-error"))) {
      const bad = c.values.filter((v) => v.bucket !== "correct");
      expect(
        bad.every((v) => v.flagged),
        c.id,
      ).toBe(true);
      expect(
        c.runFlags.some((f) => f.severity === "block"),
        c.id,
      ).toBe(true);
    }
  });

  it("finds the planted discrepancies exactly on familiar layouts", () => {
    for (const c of report.cases.filter((x) => x.tags.includes("familiar"))) {
      expect(c.counts.correct, c.id).toBe(c.values.length);
    }
  });
});
