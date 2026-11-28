import {
  type CheckDefinition,
  fieldSources,
  flagsForSourced,
  type ItemDraft,
  normalizeKey,
} from "@kit/core";
import type { Ctx } from "./definition";
import type { Line, Summary } from "./schemas";

/** Each document line, matched to the catalog by code. Unknown codes are flagged. */
export const matchLines: CheckDefinition<Ctx, Line> = {
  id: "match-lines",
  run(ctx) {
    const items: ItemDraft<Line>[] = [];
    for (const doc of ctx.extracted.document) {
      for (const line of doc.data?.lines ?? []) {
        const code = line.code.value ?? "";
        const row = code ? ctx.reference.catalog.byNormalizedKey(code)[0] : undefined;
        const qty = Number((line.quantity.value ?? "").replace(/[^\d.]/g, ""));
        const flags = [
          ...flagsForSourced(line.code, { path: "code", label: "code", critical: true }),
          ...flagsForSourced(line.quantity, {
            path: "quantity",
            label: "quantity",
            critical: true,
          }),
        ];
        if (code && !row)
          flags.push({
            code: "unknown_code",
            severity: "review",
            message: `"${code}" is not in the catalog.`,
            path: "code",
          });
        items.push({
          kind: row ? "matched" : "unknown_code",
          key: `${row ? "matched" : "unknown_code"}:${normalizeKey(code)}`,
          data: {
            code,
            description: line.description.value ?? "",
            quantity: Number.isFinite(qty) && line.quantity.value ? qty : null,
            catalogDescription: row?.data.description ?? null,
          },
          sources: row ? [ctx.reference.catalog.source(row)] : [],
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
      title: ctx.extracted.document[0]?.data?.title.value ?? null,
      lines: items.length,
      unknownCodes: items.filter((i) => i.kind === "unknown_code").length,
    },
  };
}
