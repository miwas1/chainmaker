import { sourced, sourcedRecord } from "@kit/core";
import { z } from "zod";

/** What the model extracts from one document. Values stay exactly as printed. */
export const DocumentSchema = z.object({
  title: sourced(z.string().describe("Document title or reference as printed")),
  lines: z
    .array(
      sourcedRecord(
        {
          code: z.string().describe("Item code as printed"),
          description: z.string().describe("Item description as printed"),
          quantity: z.string().describe("Quantity as printed"),
        },
        { critical: true, verifyFields: ["code", "quantity"] },
      ),
    )
    .describe("Every item line"),
});

/** The customer's own reference data that documents are checked against. */
export const CatalogRowSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
});
export type CatalogRow = z.output<typeof CatalogRowSchema>;

/** One reviewed result row. */
export const LineSchema = z.object({
  code: z.string(),
  description: z.string(),
  quantity: z.number().nullable(),
  catalogDescription: z.string().nullable(),
});
export type Line = z.output<typeof LineSchema>;

export const SummarySchema = z.object({
  title: z.string().nullable(),
  lines: z.number().int(),
  unknownCodes: z.number().int(),
});
export type Summary = z.output<typeof SummarySchema>;
