import { definePack, type Flag, normalizeKey } from "@kit/core";
import { draftOrder, summarize } from "./checks";
import { inputs, reference } from "./definition";
import { type OrderLine, OrderLineSchema, SummarySchema } from "./schemas";
import { uiManifest } from "./ui";
import { catalogUnit, convertLine } from "./units";

const CONVERSION_CODES = new Set([
  "quantity_unclear",
  "unit_missing",
  "unit_ambiguous",
  "pack_size_conflict",
  "unit_converted",
]);
const MATCH_CODES = new Set(["match_by_description", "low_confidence_match"]);

export default definePack({
  id: "email-order-desk",
  name: "Order Desk",
  version: "0.1.0",
  inputs,
  reference,
  checks: [draftOrder],
  result: {
    kinds: ["order_line"],
    itemSchema: OrderLineSchema,
    summarySchema: SummarySchema,
    summarize,
    // A corrected SKU changes the selling unit and pack size, so quantity and unit are worked
    // out again from what the customer printed. A SKU not in the catalog blocks approval.
    revise({ item, changed, reference: ref }) {
      let data = item.data as OrderLine;
      let flags: Flag[] = item.flags.filter(
        (f) => f.code !== "sku_not_in_catalog" && f.code !== "unit_not_sold",
      );
      const row = data.sku ? ref.catalog.byNormalizedKey(data.sku)[0] : undefined;
      if (changed.includes("sku")) {
        flags = flags.filter((f) => !CONVERSION_CODES.has(f.code));
        if (!row) {
          data = { ...data, catalogDescription: null, matchedBy: "reviewer" };
          flags.push({
            code: "sku_not_in_catalog",
            severity: "block",
            message: `${data.sku ?? "This SKU"} is not in the catalog.`,
            path: "sku",
          });
        } else {
          const conv = convertLine(data.orderedQuantity, data.orderedUnit, row.data);
          data = {
            ...data,
            sku: row.data.sku,
            catalogDescription: row.data.description,
            matchedBy: "reviewer",
            quantity: changed.includes("quantity") ? data.quantity : conv.quantity,
            unit: changed.includes("unit") ? data.unit : conv.unit,
          };
          flags.push(...conv.flags.filter((f) => !f.path || !changed.includes(f.path)));
        }
      }
      if (row && data.unit !== null && data.unit !== catalogUnit(row.data).name)
        flags.push({
          code: "unit_not_sold",
          severity: "block",
          message: `${row.data.sku} is sold per ${row.data.unit}, not ${data.unit}.`,
          path: "unit",
        });
      return { data, flags };
    },
  },
  ui: uiManifest,
  exports: [
    // Columns follow the review table; owners shape them to their order system's import layout
    // in Settings → Interface (order, visibility, headers).
    { id: "order-csv", label: "Draft order (CSV)", format: "csv", reviewColumns: false },
    {
      id: "review-csv",
      label: "Lines with review status (CSV)",
      format: "csv",
      statuses: ["approved", "edited", "rejected"],
    },
  ],
  intake: { email: { body: "order", attachments: "order" } },
  // A corrected or confirmed SKU match teaches the customer's part number for next time.
  learn({ item, corrections, reference: ref }) {
    const d = item.data as OrderLine;
    if (!d.customer || !d.partNumber || !d.sku) return [];
    if (!ref.catalog.byNormalizedKey(d.sku)[0]) return [];
    if (normalizeKey(d.partNumber) === normalizeKey(d.sku)) return [];
    const corrected = corrections.some((c) => c.path === "sku");
    const confirmed = item.flags.some((f) => f.resolved && MATCH_CODES.has(f.code));
    if (!corrected && !confirmed) return [];
    return [
      { set: "aliases", row: { customer: d.customer, partNumber: d.partNumber, sku: d.sku } },
    ];
  },
});
