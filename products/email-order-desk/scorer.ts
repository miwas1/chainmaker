import type { Item } from "@kit/core";
import { defineScorer } from "@kit/evals";
import { z } from "zod";
import type { OrderLine, Summary } from "./schemas";

/** What the order desk actually keyed for each line (the pilot's ground truth). */
const ExpectedSchema = z.object({
  summary: z.object({ account: z.string().nullable(), lines: z.number().int() }),
  lines: z.array(
    z.object({
      key: z.string(),
      sku: z.string().nullable(),
      quantity: z.number().nullable(),
      unit: z.string().nullable(),
    }),
  ),
});

export default defineScorer({
  expectedSchema: ExpectedSchema,
  expected: (a) => ({
    items: a.lines.map((l) => ({
      key: l.key,
      kind: "order_line",
      values: { sku: l.sku, quantity: l.quantity, unit: l.unit },
    })),
    summary: a.summary,
  }),
  itemValues: (item: Item) => {
    const d = item.data as OrderLine;
    return { sku: d.sku, quantity: d.quantity, unit: d.unit };
  },
  summaryValues: (s) => ({
    account: (s as Summary | null)?.account ?? null,
    lines: (s as Summary | null)?.lines ?? null,
  }),
  // A flag on the printed part number covers the SKU. The converted quantity and unit depend on
  // the printed quantity and unit and on the matched SKU's pack size, so flags on any of those
  // cover them.
  flagPaths: {
    sku: ["sku", "partNumber"],
    quantity: ["quantity", "unit", "orderedQuantity", "orderedUnit", "sku", "partNumber"],
    unit: ["unit", "orderedUnit", "sku", "partNumber"],
  },
  passRule: { wrongUnflagged: 0, missedUnflagged: 0 },
});
