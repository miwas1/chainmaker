import {
  type CheckDefinition,
  type Flag,
  fieldSources,
  flagsForSourced,
  type ItemDraft,
  normalizeKey,
} from "@kit/core";
import type { Ctx } from "./definition";
import type { Line, Summary } from "./schemas";

/**
 * Each printed line → a catalog code: exact code, then customer alias, then a model-assisted
 * match on the description (always flagged), else an unknown-code block.
 */
export const matchLines: CheckDefinition<Ctx, Line> = {
  id: "match-lines",
  async run(ctx) {
    const { catalog, aliases } = ctx.reference;
    const items: ItemDraft<Line>[] = [];
    const seen = new Map<string, number>();
    for (const doc of ctx.extracted.document) {
      for (const line of doc.data?.lines ?? []) {
        const code = line.code.value ?? null;
        const description = line.description.value ?? null;
        const flags: Flag[] = [
          ...flagsForSourced(line.code, { path: "code", label: "code", critical: true }),
          ...flagsForSourced(line.quantity, {
            path: "quantity",
            label: "quantity",
            critical: true,
          }),
        ];
        let row = code ? catalog.byNormalizedKey(code)[0] : undefined;
        let matchedBy: Line["matchedBy"] = row ? "code" : null;
        const sources = row ? [catalog.source(row)] : [];
        if (!row && code) {
          const alias = aliases.byNormalizedKey(code)[0];
          row = alias ? catalog.byNormalizedKey(alias.data.code)[0] : undefined;
          if (alias && row) {
            matchedBy = "alias";
            sources.push(aliases.source(alias), catalog.source(row));
          }
        }
        if (!row) {
          const query = [code, description].filter(Boolean).join(" ");
          const result = await ctx.match({
            purpose: "code",
            query,
            candidates: (query ? catalog.search(query, 8) : []).map((r) => ({
              id: r.data.code,
              text: `${r.data.code} ${r.data.description}`,
              source: catalog.source(r),
            })),
          });
          const picked = result.id ? catalog.byNormalizedKey(result.id)[0] : undefined;
          if (picked && (result.status === "matched" || result.status === "low_confidence")) {
            row = picked;
            matchedBy = "description";
            sources.push(catalog.source(picked));
            flags.push({
              code: result.status === "matched" ? "match_by_description" : "low_confidence_match",
              severity: "review",
              message: `Matched to ${picked.data.code} by description. Confirm it; approving teaches the match.`,
              path: "sku",
            });
          } else {
            flags.push({
              code: "unknown_code",
              severity: "block",
              message: `"${query}" matches nothing in the catalog.`,
              path: "sku",
            });
          }
        }
        const printedQty = line.quantity.value ?? "";
        const quantity =
          /^\d+$/.test(printedQty) && Number(printedQty) > 0 ? Number(printedQty) : null;
        if (printedQty && quantity === null)
          flags.push({
            code: "quantity_unclear",
            severity: "block",
            message: `"${printedQty}" is not a clear quantity.`,
            path: "quantity",
          });
        const base = code ? normalizeKey(code) : `DESC:${normalizeKey(description ?? "")}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        items.push({
          kind: "line",
          key: `line:${base}:${n}`,
          data: {
            code,
            description,
            quantity,
            sku: row?.data.code ?? null,
            catalogDescription: row?.data.description ?? null,
            note: null,
            matchedBy,
          },
          sources,
          fieldSources: fieldSources({
            code: line.code,
            description: line.description,
            quantity: line.quantity,
          }),
          flags,
        });
      }
    }
    return { items };
  },
};

export function summarize(ctx: Ctx, items: ItemDraft<Line>[]): { summary: Summary } {
  return {
    summary: {
      title: ctx.extracted.document.map((d) => d.data?.title.value).find(Boolean) ?? null,
      lines: items.length,
      unknownCodes: items.filter((i) => i.data.sku === null).length,
    },
  };
}
