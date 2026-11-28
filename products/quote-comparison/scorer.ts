import { formatPrecise, type Item } from "@kit/core";
import { defineScorer } from "@kit/evals";
import { z } from "zod";
import type { Cell, Summary } from "./schemas";

const ExpectedSchema = z.object({
  baseCurrency: z.string(),
  summary: z.object({ suppliers: z.number().int(), lines: z.number().int() }),
  cells: z.array(
    z.object({
      key: z.string(),
      line: z.string(),
      tierQty: z.number(),
      supplier: z.string(),
      quotedPriceMinor: z.number().int().nullable(),
      unitPriceMicros: z.number().int().nullable(),
      landedUnitCostMicros: z.number().int().nullable(),
      leadTimeDays: z.number().int().nullable(),
    }),
  ),
});

const PRICE_INPUTS = ["quotedPrice", "quotedUnit", "currency", "unitPrice"];

export default defineScorer({
  expectedSchema: ExpectedSchema,
  expected: (answer) => ({
    items: answer.cells.map((c) => ({
      key: c.key,
      kind: "quote_cell",
      label: `${c.line} × ${c.tierQty} @ ${c.supplier}`,
      values: {
        quotedPrice: c.quotedPriceMinor,
        unitPrice: c.unitPriceMicros,
        landedUnitCost: c.landedUnitCostMicros,
        leadTimeDays: c.leadTimeDays,
      },
    })),
    summary: { suppliers: answer.summary.suppliers, lines: answer.summary.lines },
  }),
  itemValues: (item: Item) => {
    const d = item.data as Cell;
    return {
      quotedPrice: d.quotedPrice?.amountMinor ?? null,
      unitPrice: d.unitPrice?.amountMicros ?? null,
      landedUnitCost: d.landedUnitCost?.amountMicros ?? null,
      leadTimeDays: d.leadTimeDays,
    };
  },
  summaryValues: (summary) => {
    const s = summary as Summary | null;
    return { suppliers: s?.suppliers ?? null, lines: s?.lines ?? null };
  },
  flagPaths: {
    quotedPrice: ["quotedPrice", "quotedUnit", "currency"],
    unitPrice: PRICE_INPUTS,
    landedUnitCost: [...PRICE_INPUTS, "freightPerUnit", "landedUnitCost"],
    leadTimeDays: ["leadTimeDays"],
  },
  passRule: { wrongUnflagged: 0, missedUnflagged: 0 },
  formatValue: (field, value) =>
    typeof value === "number" && (field === "unitPrice" || field === "landedUnitCost")
      ? formatPrecise({ amountMicros: value, currency: "NGN" })
      : String(value),
});
