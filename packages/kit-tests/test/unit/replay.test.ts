import path from "node:path";
import { runReplay } from "@kit/evals/node";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import scorer from "../../scorer";

const productDir = path.resolve(import.meta.dirname, "../..");

describe("kit test product replay set", async () => {
  const report = await runReplay({ pack, scorer, productDir });
  const codes = (id: string) =>
    new Set(
      report.cases
        .find((c) => c.id.startsWith(id))
        ?.values.flatMap((v) => v.flags.map((f) => f.code)),
    );

  it("passes the default rule: no wrong or missed value without a flag", () => {
    expect(report.cases.length).toBe(6);
    expect(report.criticalFailures).toEqual([]);
    expect(
      report.cases
        .filter((c) => !c.passed)
        .map((c) => `${c.id}: ${c.failures.join(", ")} ${c.error ?? ""}`),
    ).toEqual([]);
  });

  it("raises the flag each planted problem calls for", () => {
    expect(codes("k03")).toContain("match_by_description");
    expect(codes("k04")).toContain("unknown_code");
    expect(codes("k05")).toContain("source_unverified");
  });

  it("reads email bodies with attachments and leaves clean cases with nothing to review", () => {
    expect(report.cases.find((c) => c.id.startsWith("k06"))?.counts.correct).toBe(6);
    for (const c of report.cases.filter((x) => x.tags.includes("clean")))
      expect(
        c.values.every((v) => !v.flagged),
        c.id,
      ).toBe(true);
  });
});
