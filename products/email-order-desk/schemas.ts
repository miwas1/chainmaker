import { normalizeKey, sourced, sourcedRecord } from "@kit/core";
import { z } from "zod";

/**
 * What the model reads from one order document (the email body or an attachment). Values stay
 * exactly as printed; units, pack sizes, quantities and dates are parsed in code.
 */
export const OrderSchema = z.object({
  customerName: sourced(
    z
      .string()
      .describe("The ordering company's name as printed (not the supplier receiving the order)"),
  ),
  customerAccount: sourced(
    z.string().describe("The customer's account number with the supplier, if printed"),
  ),
  poNumber: sourced(z.string().describe("Purchase order or order reference as printed")),
  requestedDate: sourced(
    z.string().describe("Delivery or required-by date for the whole order, as printed"),
  ),
  lines: z
    .array(
      sourcedRecord(
        {
          partNumber: z
            .string()
            .describe("Part number or code as printed (the customer's own or the supplier's SKU)"),
          description: z.string().describe("Item description as printed"),
          quantity: z.string().describe("Quantity exactly as printed, without the unit"),
          unit: z
            .string()
            .describe(
              'Unit exactly as printed, e.g. "ea", "boxes", "ctn", "box of 100", "m". Null when no unit is printed',
            ),
          requestedDate: z.string().describe("Date for this line only, if one is printed"),
        },
        { critical: true, verifyFields: ["partNumber", "description", "quantity", "unit"] },
      ),
    )
    .describe("Every ordered item, in order. Not delivery notes, totals or signatures"),
});

/** Product catalog: what is sold and in which unit. `packSize` is pieces (or metres) per unit. */
export const CatalogRowSchema = z.object({
  sku: z.string().min(1),
  description: z.string().min(1),
  unit: z.string().min(1),
  packSize: z.coerce.number().int().positive(),
});
export type CatalogRow = z.output<typeof CatalogRowSchema>;

/** Customers: account, name and the addresses or @domains their orders come from. */
export const CustomerRowSchema = z.object({
  account: z.string().min(1),
  name: z.string().min(1),
  emails: z.string().optional().default(""),
});
export type CustomerRow = z.output<typeof CustomerRowSchema>;

/** Customer part number → SKU, per customer account. Learned from reviewed corrections. */
export const AliasRowSchema = z.object({
  customer: z.string().min(1),
  partNumber: z.string().min(1),
  sku: z.string().min(1),
});
export type AliasRow = z.output<typeof AliasRowSchema>;

/** Alias keys keep the customer and part number apart: "C1|A-1" never equals "C1A|-1". */
export const aliasKey = (customer: string, partNumber: string) => `${customer}|${partNumber}`;
export const normalizeAliasKey = (key: string) => key.split("|").map(normalizeKey).join("|");

/** One draft order line. `quantity` and `unit` are in the catalog's selling unit. */
export const OrderLineSchema = z.object({
  line: z.number().int().positive(),
  customer: z.string().nullable(),
  partNumber: z.string().nullable(),
  description: z.string().nullable(),
  sku: z.string().nullable(),
  catalogDescription: z.string().nullable(),
  quantity: z.number().positive().nullable(),
  unit: z.string().nullable(),
  orderedQuantity: z.string().nullable(),
  orderedUnit: z.string().nullable(),
  requestedDate: z.string().nullable(),
  poNumber: z.string().nullable(),
  matchedBy: z.enum(["alias", "sku", "description", "reviewer"]).nullable(),
});
export type OrderLine = z.output<typeof OrderLineSchema>;

export const SummarySchema = z.object({
  customer: z.string().nullable(),
  account: z.string().nullable(),
  poNumber: z.string().nullable(),
  lines: z.number().int(),
  needsReview: z.number().int(),
});
export type Summary = z.output<typeof SummarySchema>;
