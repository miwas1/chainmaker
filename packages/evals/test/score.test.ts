import type { Flag, Item } from "@kit/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { renderHtmlReport, type Scorer, scoreCase, summarizeReport } from "../src/index";

type Answer = { items: { key: string; amount: number | null }[]; total: number };

const scorer: Scorer<Answer> = {
  expectedSchema: z.object({
    items: z.array(z.object({ key: z.string(), amount: z.number().nullable() })),
    total: z.number(),
  }),
  expected: (a) => ({
    items: a.items.map((i) => ({ key: i.key, kind: "k", values: { amount: i.amount } })),
    summary: { total: a.total },
  }),
  itemValues: (item) => ({ amount: (item.data as { amount: number | null }).amount }),
  summaryValues: (s) => ({ total: (s as { total: number | null }).total }),
};

const item = (key: string, amount: number | null, flags: Flag[] = []): Item => ({
  id: key,
  kind: "k",
  key,
  data: { amount },
  sources: [],
  fieldSources: {},
  status: "proposed",
  flags,
});
const review = (path?: string): Flag => ({ code: "x", severity: "review", message: "m", path });

describe("scoreCase", () => {
  const answer: Answer = {
    items: [
      { key: "a", amount: 1 },
      { key: "b", amount: 2 },
      { key: "c", amount: 3 },
      { key: "d", amount: 4 },
      { key: "e", amount: 5 },
      { key: "f", amount: 6 },
    ],
    total: 10,
  };

  it("puts every expected value in the right bucket", () => {
    const { counts, values } = scoreCase({
      scorer,
      answer,
      items: [
        item("a", 1),
        item("b", 99, [review("amount")]),
        item("c", 99, [review("other")]),
        item("d", null, [review("amount")]),
        item("f", null),
        item("x", 7),
      ],
      summary: { total: 10 },
      runFlags: [],
    });
    expect(values.find((v) => v.key === "a")?.bucket).toBe("correct");
    expect(values.find((v) => v.key === "b")?.bucket).toBe("wrong_flagged");
    // A flag on a different field does not cover this one.
    expect(values.find((v) => v.key === "c")?.bucket).toBe("wrong_unflagged");
    // Left empty with a flag asking the reviewer to fill it in: an abstention.
    expect(values.find((v) => v.key === "d")?.bucket).toBe("abstained");
    expect(values.find((v) => v.key === "e")?.bucket).toBe("missed_unflagged");
    // Left empty silently: a miss, the same as a missing item.
    expect(values.find((v) => v.key === "f")?.bucket).toBe("missed_unflagged");
    expect(values.find((v) => v.key === "x")?.bucket).toBe("extra");
    expect(counts).toMatchObject({
      correct: 2,
      wrong_flagged: 1,
      wrong_unflagged: 1,
      abstained: 1,
      missed_unflagged: 2,
      extra: 1,
    });
  });

  it("counts a missing item as flagged when a run-level block flag exists, and item-wide flags cover every field", () => {
    const { values } = scoreCase({
      scorer,
      answer: {
        items: [
          { key: "a", amount: 1 },
          { key: "b", amount: 2 },
        ],
        total: 3,
      },
      items: [item("a", 5, [review()])],
      summary: { total: 9 },
      runFlags: [{ code: "total_mismatch", severity: "block", message: "m" }],
    });
    expect(values.map((v) => v.bucket)).toEqual([
      "wrong_flagged",
      "missed_flagged",
      "wrong_flagged",
    ]);
  });

  it("summarises rates, applies the pass rule and renders an escaped HTML report", () => {
    const scored = scoreCase({
      scorer,
      answer: { items: [{ key: "<a>", amount: 1 }], total: 1 },
      items: [item("<a>", 2)],
      summary: { total: 1 },
      runFlags: [],
    });
    const report = summarizeReport({
      product: "p",
      packVersion: "0.1.0",
      mode: "replay",
      passRule: undefined,
      wallMs: 5,
      cases: [
        {
          id: "c1",
          tags: [],
          passed: false,
          failures: [],
          counts: scored.counts,
          values: scored.values,
          runFlags: [],
          itemCount: 1,
          expectedItemCount: 1,
          costMicroUsd: 1500,
          modelCalls: 1,
          wallMs: 5,
        },
      ],
    });
    expect(report.passed).toBe(false);
    expect(report.criticalFailures).toHaveLength(1);
    expect(report.rates.accuracy).toBe(0.5);
    const html = renderHtmlReport(report);
    expect(html).toContain("&lt;a&gt;");
    expect(html).not.toContain("<a>");
  });
});
