import { MoneySchema, PreciseMoneySchema, sourced, sourcedRecord } from "@kit/core";
import { z } from "zod";

/** The buyer's quote request: items, units and the quantity tiers to price. */
export const RequestSchema = z.object({
  requestReference: sourced(z.string().describe("Request / RFQ number as printed")),
  requestDate: sourced(z.string().describe("Request date as printed")),
  lines: z
    .array(
      sourcedRecord(
        {
          itemCode: z.string().describe("Item code as printed"),
          description: z.string().describe("Item description as printed"),
          unit: z.string().describe("Unit the buyer wants prices in, as printed (e.g. each)"),
          quantities: z
            .string()
            .describe("All requested quantity tiers as printed, e.g. '100 / 500 / 1000'"),
        },
        { critical: true, verifyFields: ["itemCode", "unit", "quantities"] },
      ),
    )
    .describe("Every requested item"),
});

/** One supplier's reply. Every price break is its own line. */
export const QuoteSchema = z.object({
  supplierName: sourced(z.string().describe("Supplier (quote issuer) name as printed")),
  quoteReference: sourced(z.string().describe("Quote number as printed")),
  quoteDate: sourced(z.string().describe("Quote date as printed")),
  validUntil: sourced(z.string().describe("Date the quote is valid until, as printed")),
  currency: sourced(z.string().describe("Currency code or symbol as printed")),
  freight: sourced(
    z
      .string()
      .describe(
        "Freight / delivery charge as printed: an amount, or wording like 'included' or 'FOB'",
      ),
  ),
  leadTime: sourced(z.string().describe("Lead time / delivery time as printed")),
  exclusions: sourced(z.string().describe("Exclusions or conditions as printed")),
  lines: z
    .array(
      sourcedRecord(
        {
          itemCode: z
            .string()
            .describe("Item code as printed (may be the buyer's code, or absent)"),
          description: z.string().describe("Item description as printed"),
          quantity: z.string().describe("Quantity this price applies to, as printed"),
          unit: z
            .string()
            .describe("Unit of the quantity and price, as printed (e.g. 'each', 'box of 100')"),
          unitPrice: z.string().describe("Price per unit exactly as printed"),
        },
        { critical: true, verifyFields: ["quantity", "unit", "unitPrice"] },
      ),
    )
    .describe("Every priced line, one per item and quantity break"),
});

export const UnitRowSchema = z.object({
  unit: z.string().min(1),
  baseUnit: z.string().min(1),
  factor: z.string().regex(/^\d+(\.\d+)?$/, "factor must be a number"),
});
export type UnitRow = z.output<typeof UnitRowSchema>;

export const RateRowSchema = z.object({
  currency: z.string().regex(/^[A-Za-z]{3}$/, "use a 3-letter currency code"),
  rate: z.string().regex(/^\d+(\.\d+)?$/, "rate must be a number"),
});
export type RateRow = z.output<typeof RateRowSchema>;

/** One cell of the comparison grid: an item, at a quantity tier, from a supplier. */
export const CellSchema = z.object({
  line: z.string(),
  lineDescription: z.string(),
  tier: z.string(),
  tierQty: z.number(),
  requestedUnit: z.string(),
  supplier: z.string(),
  quotedPrice: MoneySchema.nullable(),
  quotedUnit: z.string().nullable(),
  unitPrice: PreciseMoneySchema.nullable(),
  freightPerUnit: PreciseMoneySchema.nullable(),
  landedUnitCost: PreciseMoneySchema.nullable(),
  leadTimeDays: z.number().int().nullable(),
  validUntil: z.string().nullable(),
  currency: z.string().nullable(),
  exclusions: z.string(),
});
export type Cell = z.output<typeof CellSchema>;

export const SummarySchema = z.object({
  requestReference: z.string().nullable(),
  baseCurrency: z.string(),
  suppliers: z.number().int(),
  lines: z.number().int(),
  tiers: z.number().int(),
  cells: z.number().int(),
  cellsNeedingReview: z.number().int(),
});
export type Summary = z.output<typeof SummarySchema>;
