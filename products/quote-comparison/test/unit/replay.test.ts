import path from "node:path";
import { runReplay } from "@kit/evals/node";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import scorer from "../../scorer";

const productDir = path.resolve(import.meta.dirname, "../..");

describe("quote comparison replay set (recorded model answers)", async () => {
  const report = await runReplay({ pack, scorer, productDir });

  it("has at least 10 cases including unfamiliar layouts", () => {
    expect(report.cases.length).toBeGreaterThanOrEqual(10);
    expect(report.cases.filter((c) => c.tags.includes("unfamiliar")).length).toBeGreaterThanOrEqual(
      3,
    );
  });

  it("passes the default rule: no wrong or missed value without a flag", () => {
    expect(report.criticalFailures).toEqual([]);
    expect(
      report.cases
        .filter((c) => !c.passed)
        .map((c) => `${c.id}: ${c.failures.join(", ")} ${c.error ?? ""}`),
    ).toEqual([]);
  });

  it("flags every planted issue", () => {
    const codes = (id: string) =>
      new Set(
        report.cases
          .find((c) => c.id.startsWith(id))
          ?.values.flatMap((v) => v.flags.map((f) => f.code)),
      );
    expect(codes("q02")).toContain("currency_missing");
    expect(codes("q03")).toContain("freight_missing");
    expect(codes("q03")).toContain("lead_time_vague");
    expect(codes("q04")).toContain("tier_not_quoted");
    expect(codes("q05")).toContain("pack_size_missing");
    expect(codes("q06")).toContain("quote_expired");
    expect(codes("q07")).toContain("low_confidence_match");
    expect(codes("q08")).toContain("source_unverified");
  });

  it("clean cases have nothing to review", () => {
    for (const c of report.cases.filter((x) => x.tags.includes("clean"))) {
      expect(
        c.values.every((v) => !v.flagged),
        c.id,
      ).toBe(true);
    }
  });
});
