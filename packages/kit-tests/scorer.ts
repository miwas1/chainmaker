import type { Item } from "@kit/core";
import { defineScorer } from "@kit/evals";
import { z } from "zod";
import type { Line, Summary } from "./schemas";

const ExpectedSchema = z.object({
  summary: z.object({ lines: z.number().int(), unknownCodes: z.number().int() }),
  lines: z.array(
    z.object({ key: z.string(), sku: z.string().nullable(), quantity: z.number().nullable() }),
  ),
});

export default defineScorer({
  expectedSchema: ExpectedSchema,
  expected: (a) => ({
    items: a.lines.map((l) => ({
      key: l.key,
      kind: "line",
      values: { sku: l.sku, quantity: l.quantity },
    })),
    summary: a.summary,
  }),
  itemValues: (item: Item) => ({
    sku: (item.data as Line).sku,
    quantity: (item.data as Line).quantity,
  }),
  summaryValues: (s) => ({
    lines: (s as Summary | null)?.lines ?? null,
    unknownCodes: (s as Summary | null)?.unknownCodes ?? null,
  }),
  flagPaths: { sku: ["sku", "code"], quantity: ["quantity", "sku", "code"] },
  passRule: { wrongUnflagged: 0, missedUnflagged: 0 },
});
