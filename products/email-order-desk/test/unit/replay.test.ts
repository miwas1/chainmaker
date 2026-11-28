import path from "node:path";
import { runReplay } from "@kit/evals/node";
import { describe, expect, it } from "vitest";
import pack from "../../pack";
import scorer from "../../scorer";

const productDir = path.resolve(import.meta.dirname, "../..");

describe("order desk replay set (recorded model answers)", async () => {
  const report = await runReplay({ pack, scorer, productDir });
  const codes = (id: string) =>
    new Set(
      report.cases
        .find((c) => c.id.startsWith(id))
        ?.values.flatMap((v) => v.flags.map((f) => f.code)),
    );
  const runCodes = (id: string) =>
    new Set(report.cases.find((c) => c.id.startsWith(id))?.runFlags.map((f) => f.code));

  it("has at least 20 orders, with a separate unfamiliar group", () => {
    expect(report.cases.length).toBeGreaterThanOrEqual(20);
    expect(report.cases.filter((c) => c.tags.includes("unfamiliar")).length).toBeGreaterThanOrEqual(
      5,
    );
  });

  it("has no wrong or missing item, unit or quantity without a flag", () => {
    expect(report.criticalFailures).toEqual([]);
    expect(report.totals.wrong_unflagged).toBe(0);
    expect(report.totals.missed_unflagged).toBe(0);
    expect(
      report.cases
        .filter((c) => !c.passed)
        .map((c) => `${c.id}: ${c.failures.join(", ")} ${c.error ?? ""}`),
    ).toEqual([]);
  });

  it("passes the unfamiliar group on its own", () => {
    const unfamiliar = report.cases.filter((c) => c.tags.includes("unfamiliar"));
    expect(unfamiliar.every((c) => c.passed && c.counts.wrong_unflagged === 0)).toBe(true);
  });

  it("raises the flag each planted problem calls for", () => {
    expect(codes("o06")).toContain("unit_missing");
    expect(codes("o07")).toContain("pack_size_conflict");
    expect(codes("o08")).toContain("pack_size_conflict");
    expect(codes("o09")).toContain("quantity_unclear");
    expect(codes("o10")).toContain("possible_duplicate");
    expect(codes("o11")).toContain("possible_duplicate");
    expect(codes("o12")).toContain("match_by_description");
    expect(codes("o13")).toContain("low_confidence_match");
    expect(codes("o14")).toContain("unknown_part_number");
    expect(codes("o15")).toContain("match_by_description");
    expect(codes("o16")).toContain("source_unverified");
    expect(codes("o17")).toContain("source_unverified");
    expect(codes("o18")).toContain("source_unverified");
    expect(codes("o19")).toContain("date_ambiguous");
    expect(codes("o23")).toContain("match_by_description");
    expect(runCodes("u01")).toContain("customer_unknown");
  });

  it("blocks every unit, pack-size and quantity problem", () => {
    for (const id of ["o06", "o07", "o08", "o09", "u06"]) {
      const c = report.cases.find((x) => x.id.startsWith(id));
      expect(
        c?.values.some((v) => v.flags.some((f) => f.severity === "block")),
        id,
      ).toBe(true);
    }
  });

  it("leaves clean orders with nothing to review", () => {
    for (const c of report.cases.filter((x) => x.tags.includes("clean"))) {
      expect(
        c.values.every((v) => !v.flagged),
        c.id,
      ).toBe(true);
      expect(c.counts.correct, c.id).toBe(c.values.length);
    }
  });
});
