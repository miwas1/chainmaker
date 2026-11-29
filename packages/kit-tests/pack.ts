import { definePack, type Flag, normalizeKey } from "@kit/core";
import { matchLines, summarize } from "./checks";
import { inputs, reference } from "./definition";
import { type Line, LineSchema, SummarySchema } from "./schemas";
import { uiManifest } from "./ui";

const MATCH_CODES = new Set(["match_by_description", "low_confidence_match"]);

export default definePack({
  id: "kit-tests",
  name: "Kit Test Desk",
  version: "0.1.0",
  inputs,
  reference,
  checks: [matchLines],
  result: {
    kinds: ["line"],
    itemSchema: LineSchema,
    summarySchema: SummarySchema,
    summarize,
    // A corrected SKU is looked up again; one not in the catalog blocks approval.
    revise({ item, changed, reference: ref }) {
      let data = item.data as Line;
      let flags: Flag[] = item.flags.filter((f) => f.code !== "sku_not_in_catalog");
      if (changed.includes("sku")) {
        const row = data.sku ? ref.catalog.byNormalizedKey(data.sku)[0] : undefined;
        data = {
          ...data,
          sku: row?.data.code ?? data.sku,
          catalogDescription: row?.data.description ?? null,
          matchedBy: "reviewer",
        };
        if (!row)
          flags = [
            ...flags,
            {
              code: "sku_not_in_catalog",
              severity: "block",
              message: `${data.sku ?? "This SKU"} is not in the catalog.`,
              path: "sku",
            },
          ];
      }
      return { data, flags };
    },
  },
  ui: uiManifest,
  exports: [
    { id: "lines-csv", label: "Lines (CSV)", format: "csv", reviewColumns: false },
    { id: "review-csv", label: "Lines with review status (CSV)", format: "csv" },
  ],
  intake: { email: { body: "document", attachments: "document" } },
  // A corrected or confirmed match teaches the printed code as an alias.
  learn({ item, corrections, reference: ref }) {
    const d = item.data as Line;
    if (!d.code || !d.sku || normalizeKey(d.code) === normalizeKey(d.sku)) return [];
    if (!ref.catalog.byNormalizedKey(d.sku)[0]) return [];
    const corrected = corrections.some((c) => c.path === "sku");
    const confirmed = item.flags.some((f) => f.resolved && MATCH_CODES.has(f.code));
    return corrected || confirmed
      ? [{ set: "aliases", row: { partNumber: d.code, code: d.sku } }]
      : [];
  },
});
