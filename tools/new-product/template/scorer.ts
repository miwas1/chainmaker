import type { Item } from "@kit/core";
import { defineScorer } from "@kit/evals";
import { z } from "zod";
import type { Line, Summary } from "./schemas";

const ExpectedSchema = z.object({
  summary: z.object({ lines: z.number().int(), unknownCodes: z.number().int() }),
  items: z.array(z.object({ key: z.string(), kind: z.string(), quantity: z.number().nullable() })),
});

export default defineScorer({
  expectedSchema: ExpectedSchema,
  expected: (a) => ({
    items: a.items.map((i) => ({ key: i.key, kind: i.kind, values: { quantity: i.quantity } })),
    summary: a.summary,
  }),
  itemValues: (item: Item) => ({ quantity: (item.data as Line).quantity }),
  summaryValues: (s) => ({
    lines: (s as Summary | null)?.lines ?? null,
    unknownCodes: (s as Summary | null)?.unknownCodes ?? null,
  }),
  passRule: { wrongUnflagged: 0, missedUnflagged: 0 },
});
