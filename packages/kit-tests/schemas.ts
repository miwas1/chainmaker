import { sourced, sourcedRecord } from "@kit/core";
import { z } from "zod";

/** What the model reads from one order document. Values stay exactly as printed. */
export const DocumentSchema = z.object({
  title: sourced(z.string().describe("Order reference as printed")),
  lines: z
    .array(
      sourcedRecord(
        {
          code: z.string().describe("Item code as printed (ours or the customer's own)"),
          description: z.string().describe("Item description as printed"),
          quantity: z.string().describe("Quantity as printed"),
        },
        { critical: true, verifyFields: ["code", "description", "quantity"] },
      ),
    )
    .describe("Every ordered line"),
});

export const CatalogRowSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
});
export type CatalogRow = z.output<typeof CatalogRowSchema>;

/** Customer part number → catalog code. Learned from reviewed corrections. */
export const AliasRowSchema = z.object({ partNumber: z.string().min(1), code: z.string().min(1) });
export type AliasRow = z.output<typeof AliasRowSchema>;

export const LineSchema = z.object({
  code: z.string().nullable(),
  description: z.string().nullable(),
  quantity: z.number().int().positive().nullable(),
  sku: z.string().nullable(),
  catalogDescription: z.string().nullable(),
  note: z.string().nullable(),
  matchedBy: z.enum(["code", "alias", "description", "reviewer"]).nullable(),
});
export type Line = z.output<typeof LineSchema>;

export const SummarySchema = z.object({
  title: z.string().nullable(),
  lines: z.number().int(),
  unknownCodes: z.number().int(),
});
export type Summary = z.output<typeof SummarySchema>;
