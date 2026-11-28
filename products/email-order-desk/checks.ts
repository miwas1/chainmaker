import {
  type CheckDefinition,
  type Flag,
  fieldSources,
  flagsForSourced,
  type ItemDraft,
  normalizeKey,
  normalizeName,
  parseDate,
  type ReferenceAccessor,
  type ReferenceRow,
  type Sourced,
  type SourceRef,
} from "@kit/core";
import type { Ctx } from "./definition";
import {
  type AliasRow,
  aliasKey,
  type CatalogRow,
  type CustomerRow,
  type OrderLine,
  type Summary,
} from "./schemas";
import { convertLine } from "./units";

type Line = NonNullable<Ctx["extracted"]["order"][number]["data"]>["lines"][number];

/** Which customer sent the order: account number, then sender address, then printed name. */
export function resolveCustomer(ctx: Ctx): {
  row: ReferenceRow<CustomerRow> | null;
  via: string | null;
} {
  const customers = ctx.reference.customers;
  const docs = ctx.extracted.order.map((d) => d.data).filter((d) => d !== null);
  for (const d of docs) {
    const account = d.customerAccount.value;
    const hit = account ? customers.byNormalizedKey(account)[0] : undefined;
    if (hit) return { row: hit, via: "account" };
  }
  const from = ctx.run.email?.from.toLowerCase();
  if (from) {
    const domain = from.slice(from.lastIndexOf("@"));
    const hit = customers.all().find((c) =>
      c.data.emails
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean)
        .some((e) => e === from || e === domain),
    );
    if (hit) return { row: hit, via: "email" };
  }
  for (const d of docs) {
    const name = d.customerName.value ? normalizeName(d.customerName.value) : "";
    const hit = name ? customers.all().find((c) => normalizeName(c.data.name) === name) : undefined;
    if (hit) return { row: hit, via: "name" };
  }
  return { row: null, via: null };
}

export interface SkuMatch {
  row: ReferenceRow<CatalogRow> | null;
  by: OrderLine["matchedBy"];
  sources: SourceRef[];
  flags: Flag[];
}

/** Alias for this customer, then our own SKU, then model-assisted matching on the description. */
async function matchSku(
  ctx: Ctx,
  account: string | null,
  partNumber: string | null,
  description: string | null,
): Promise<SkuMatch> {
  const catalog = ctx.reference.catalog;
  if (account && partNumber) {
    const alias = ctx.reference.aliases.byNormalizedKey(aliasKey(account, partNumber))[0];
    if (alias) {
      const row = catalog.byNormalizedKey(alias.data.sku)[0] ?? null;
      return row
        ? {
            row,
            by: "alias",
            sources: [ctx.reference.aliases.source(alias), catalog.source(row)],
            flags: [],
          }
        : {
            row: null,
            by: null,
            sources: [ctx.reference.aliases.source(alias)],
            flags: [
              {
                code: "alias_sku_missing",
                severity: "block",
                message: `This customer's part number maps to ${alias.data.sku}, which is not in the catalog.`,
                path: "sku",
              },
            ],
          };
    }
  }
  if (partNumber) {
    const row = catalog.byNormalizedKey(partNumber)[0];
    if (row) return { row, by: "sku", sources: [catalog.source(row)], flags: [] };
  }
  const query = [partNumber, description].filter(Boolean).join(" ");
  const candidates = query ? catalog.search(query, 8) : [];
  const result = await ctx.match({
    purpose: "sku",
    query,
    candidates: candidates.map((r) => ({
      id: r.data.sku,
      text: catalogText(r.data),
      source: catalog.source(r),
    })),
  });
  const row = result.id ? (catalog.byNormalizedKey(result.id)[0] ?? null) : null;
  if (result.status === "matched" && row)
    return {
      row,
      by: "description",
      sources: [catalog.source(row)],
      flags: [
        {
          code: "match_by_description",
          severity: "review",
          message: `New part number for this customer, matched to ${row.data.sku} by description. Confirm it; approving teaches the match.`,
          path: "sku",
          sources: [catalog.source(row)],
        },
      ],
    };
  if (result.status === "low_confidence" && row)
    return {
      row,
      by: "description",
      sources: [catalog.source(row)],
      flags: [
        {
          code: "low_confidence_match",
          severity: "review",
          message: `Possible match ${row.data.sku}, but not a confident one. Check the SKU.`,
          path: "sku",
          sources: [catalog.source(row)],
        },
      ],
    };
  return {
    row: null,
    by: null,
    sources: [],
    flags: [
      {
        code: "unknown_part_number",
        severity: "block",
        message: `No catalog item matches "${query || "this line"}". Choose the SKU or reject the line.`,
        path: "sku",
      },
    ],
  };
}

export function catalogText(row: CatalogRow): string {
  return `${row.sku} ${row.description}, sold per ${row.unit}${row.packSize > 1 ? ` of ${row.packSize}` : ""}`;
}

function dateFlags(
  value: Sourced<string> | undefined,
  ctx: Ctx,
): { date: string | null; flags: Flag[] } {
  if (!value?.value) return { date: null, flags: [] };
  const parsed = parseDate(value.value, { order: ctx.settings.dateOrder });
  if (parsed.ok) return { date: parsed.date, flags: [] };
  return {
    date: null,
    flags: [
      {
        code: parsed.reason === "ambiguous" ? "date_ambiguous" : "date_unclear",
        severity: "review",
        message:
          parsed.reason === "ambiguous"
            ? `The requested date "${value.value}" could be read two ways. Confirm it.`
            : `The requested date "${value.value}" could not be read.`,
        path: "requestedDate",
      },
    ],
  };
}

/** Item key: the printed part number plus its occurrence, so a dropped line never shifts others. */
function lineKey(
  partNumber: string | null,
  description: string | null,
  seen: Map<string, number>,
): string {
  const base = partNumber ? normalizeKey(partNumber) : `DESC:${normalizeKey(description ?? "")}`;
  const n = (seen.get(base) ?? 0) + 1;
  seen.set(base, n);
  return `line:${base}:${n}`;
}

export const draftOrder: CheckDefinition<Ctx, OrderLine> = {
  id: "draft-order",
  async run(ctx) {
    const customer = resolveCustomer(ctx);
    const account = customer.row?.data.account ?? null;
    const runFlags: Flag[] = [];
    if (!customer.row)
      runFlags.push({
        code: "customer_unknown",
        severity: "review",
        message:
          "The customer could not be matched to the customer list, so their part numbers could not be used. Check the customer.",
      });
    const items: ItemDraft<OrderLine>[] = [];
    const seen = new Map<string, number>();
    let position = 0;
    for (const doc of ctx.extracted.order) {
      const data = doc.data;
      if (!data) continue;
      const po =
        data.poNumber.value ??
        ctx.extracted.order.map((d) => d.data?.poNumber.value).find(Boolean) ??
        null;
      for (const line of data.lines as Line[]) {
        position++;
        const partNumber = line.partNumber.value ?? null;
        const description = line.description.value ?? null;
        const match = await matchSku(ctx, account, partNumber, description);
        const conversion = convertLine(
          line.quantity.value ?? null,
          line.unit.value ?? null,
          match.row?.data ?? null,
        );
        const date = dateFlags(
          line.requestedDate.value ? line.requestedDate : data.requestedDate,
          ctx,
        );
        const flags: Flag[] = [
          ...(partNumber || description
            ? flagsForSourced(line.partNumber.value ? line.partNumber : line.description, {
                path: "partNumber",
                label: "part number",
                critical: true,
              })
            : []),
          ...(line.quantity.value
            ? flagsForSourced(line.quantity, {
                path: "quantity",
                label: "quantity",
                critical: true,
              })
            : []),
          ...(line.unit.value
            ? flagsForSourced(line.unit, { path: "unit", label: "unit", critical: true })
            : []),
          ...match.flags,
          ...conversion.flags,
          ...date.flags,
        ];
        items.push({
          kind: "order_line",
          key: lineKey(partNumber, description, seen),
          data: {
            line: position,
            customer: account,
            partNumber,
            description,
            sku: match.row?.data.sku ?? null,
            catalogDescription: match.row?.data.description ?? null,
            quantity: conversion.quantity,
            unit: conversion.unit,
            orderedQuantity: line.quantity.value ?? null,
            orderedUnit: line.unit.value ?? null,
            requestedDate: date.date,
            poNumber: po,
            matchedBy: match.by,
          },
          sources: [
            ...match.sources,
            ...(customer.row ? [ctx.reference.customers.source(customer.row)] : []),
          ],
          fieldSources: fieldSources({
            partNumber: line.partNumber,
            description: line.description,
            orderedQuantity: line.quantity,
            quantity: line.quantity,
            orderedUnit: line.unit.value ? line.unit : undefined,
            unit: line.unit.value ? line.unit : undefined,
            requestedDate: line.requestedDate.value ? line.requestedDate : data.requestedDate,
          }),
          flags,
        });
      }
    }
    // The same SKU twice (often the body repeating the attached PO) is probably one line.
    const bySku = new Map<string, ItemDraft<OrderLine>[]>();
    for (const item of items)
      if (item.data.sku) bySku.set(item.data.sku, [...(bySku.get(item.data.sku) ?? []), item]);
    for (const [sku, group] of bySku) {
      if (group.length < 2) continue;
      for (const item of group)
        item.flags = [
          ...(item.flags ?? []),
          {
            code: "possible_duplicate",
            severity: "review",
            message: `${sku} appears on ${group.length} lines (lines ${group.map((g) => g.data.line).join(", ")}). Reject the repeat if it is the same line.`,
          },
        ];
    }
    return { items, flags: runFlags };
  },
};

export function summarize(ctx: Ctx, items: ItemDraft<OrderLine>[]): { summary: Summary } {
  const customer = resolveCustomer(ctx).row;
  const first = ctx.extracted.order.map((d) => d.data).find((d) => d !== null);
  return {
    summary: {
      customer: customer?.data.name ?? first?.customerName.value ?? null,
      account: customer?.data.account ?? null,
      poNumber: items[0]?.data.poNumber ?? first?.poNumber.value ?? null,
      lines: items.length,
      needsReview: items.filter((i) => (i.flags ?? []).some((f) => f.severity !== "info")).length,
    },
  };
}

export type CatalogAccessor = ReferenceAccessor<CatalogRow>;
export type AliasAccessor = ReferenceAccessor<AliasRow>;
