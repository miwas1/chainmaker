import {
  addPrecise,
  type CheckDefinition,
  currencyFromMarker,
  dividePrecise,
  type FieldSource,
  type Flag,
  fieldSources,
  flagsForSourced,
  type ItemDraft,
  type Money,
  multiplyPrecise,
  normalizeKey,
  normalizeName,
  normalizeText,
  normalizeUnit,
  type PreciseMoney,
  parseAmount,
  parseDate,
  parseLeadTime,
  parseQuantityList,
  parseUnit,
  type Sourced,
  toPrecise,
  type UnitParse,
  type Verified,
} from "@kit/core";
import type { z } from "zod";
import type { Ctx } from "./definition";
import type { Cell, QuoteSchema, RequestSchema, Summary } from "./schemas";

type VerifiedQuote = Verified<z.output<typeof QuoteSchema>>;
type VerifiedRequest = Verified<z.output<typeof RequestSchema>>;
type QuoteLine = VerifiedQuote["lines"][number];

interface RequestLine {
  code: string;
  description: string;
  unitText: string;
  unit: UnitParse | null;
  tiers: number[];
  sources: Record<string, FieldSource>;
  flags: Flag[];
}

interface Supplier {
  documentId: string;
  name: string;
  currency: string | null;
  rate: string | null;
  freightTotal: PreciseMoney | null;
  freightKnown: boolean;
  leadTimeDays: number | null;
  validUntil: string | null;
  exclusions: string;
  lines: QuoteLine[];
  flags: Flag[];
  sources: Record<string, FieldSource>;
}

const FREE_FREIGHT = /\b(included|incl|free|delivered|carriage paid|ddp|dap|no charge|n\/c|nil)\b/;
const NO_FREIGHT =
  /\b(fob|exw|ex works|ex-works|collection|collect|excluded|extra|tbc|to be confirmed|at cost)\b/;
const tokens = (s: string) =>
  new Set(
    normalizeText(s)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length > 1),
  );

function unitTable(ctx: Ctx): Record<string, UnitParse> {
  const out: Record<string, UnitParse> = {};
  for (const row of ctx.reference.units.all()) {
    out[normalizeUnit(row.data.unit)] = {
      base: normalizeUnit(row.data.baseUnit),
      factor: Number(row.data.factor),
    };
  }
  return out;
}

function sourcedValue(value: Sourced<string> | undefined): string | null {
  return value?.value ?? null;
}

function parseRequest(
  ctx: Ctx,
  units: Record<string, UnitParse>,
): { lines: RequestLine[]; reference: string | null; asOf: string | null; flags: Flag[] } {
  const doc = ctx.extracted.request[0];
  const flags: Flag[] = [];
  const r: VerifiedRequest | null = (doc?.data as VerifiedRequest | null) ?? null;
  if (!doc || !r)
    return {
      lines: [],
      reference: null,
      asOf: null,
      flags: [
        { code: "no_request", severity: "block", message: "The quote request could not be read." },
      ],
    };
  const date = r.requestDate.value
    ? parseDate(r.requestDate.value, { order: ctx.settings.dateOrder })
    : null;
  const lines = r.lines.map((line): RequestLine => {
    const lineFlags: Flag[] = [];
    const unitResult = parseUnit(line.unit.value, units);
    if (!unitResult.ok)
      lineFlags.push({
        code: "unit_ambiguous",
        severity: "block",
        message: `The requested unit "${line.unit.value ?? ""}" is not clear.`,
        path: "requestedUnit",
      });
    const tiers = parseQuantityList(line.quantities.value);
    if (tiers.length === 0)
      lineFlags.push({
        code: "quantity_unclear",
        severity: "block",
        message: "The requested quantities could not be read.",
        path: "tier",
      });
    lineFlags.push(
      ...flagsForSourced(line.itemCode, { path: "line", label: "requested item", critical: false }),
    );
    return {
      code: line.itemCode.value ?? line.description.value ?? "?",
      description: line.description.value ?? "",
      unitText: line.unit.value ?? "",
      unit: unitResult.ok ? unitResult.unit : null,
      tiers,
      sources: fieldSources({
        line: line.itemCode,
        lineDescription: line.description,
        tier: line.quantities,
        requestedUnit: line.unit,
      }),
      flags: lineFlags,
    };
  });
  return {
    lines,
    reference: sourcedValue(r.requestReference),
    asOf: date?.ok ? date.date : null,
    flags,
  };
}

function parseSupplier(
  ctx: Ctx,
  doc: Ctx["extracted"]["quote"][number],
  asOf: string | null,
): Supplier | null {
  const q = doc.data as VerifiedQuote | null;
  if (!q) return null;
  const base = ctx.settings.currency;
  const flags: Flag[] = [];
  const name = q.supplierName.value ?? doc.filename;
  // Header values that change every price: a misread one must never pass unflagged.
  for (const [field, path, label, critical] of [
    ["currency", "currency", "currency", true],
    ["freight", "freightPerUnit", "freight", false],
    ["leadTime", "leadTimeDays", "lead time", false],
    ["validUntil", "validUntil", "validity date", false],
    ["supplierName", "supplier", "supplier name", false],
  ] as const) {
    if (q[field].value) flags.push(...flagsForSourced(q[field], { path, label, critical }));
  }
  const marker = q.currency.value ?? "";
  const currency = marker ? currencyFromMarker(marker) : null;
  if (!currency) {
    flags.push({
      code: "currency_missing",
      severity: "block",
      message: marker
        ? `The quote's currency "${marker}" is not clear.`
        : "The quote does not state a currency.",
      path: "currency",
    });
  }
  let rate: string | null = null;
  if (currency === base) rate = "1";
  else if (currency) {
    const row = ctx.reference.rates.byKey(currency)[0];
    if (row) rate = row.data.rate;
    else
      flags.push({
        code: "rate_missing",
        severity: "block",
        message: `No ${currency} to ${base} rate in your currency rates.`,
        path: "unitPrice",
      });
  }
  // Freight
  const freightText = normalizeText(q.freight.value ?? "");
  let freightTotal: PreciseMoney | null = null;
  let freightKnown = false;
  if (freightText && FREE_FREIGHT.test(freightText) && !NO_FREIGHT.test(freightText)) {
    freightTotal = { amountMicros: 0, currency: base };
    freightKnown = true;
  } else if (freightText && !NO_FREIGHT.test(freightText) && currency && rate) {
    const parsed = parseAmount(freightText, currency);
    if (parsed.ok) {
      freightTotal = multiplyPrecise(
        toPrecise({ amountMinor: parsed.minor, currency }),
        rate,
        base,
      );
      freightKnown = true;
    }
  }
  if (!freightKnown) {
    flags.push({
      code: "freight_missing",
      severity: "review",
      message: freightText
        ? "Freight is not priced (for example FOB or 'to be confirmed'), so landed cost is unknown."
        : "The quote does not state freight, so landed cost is unknown.",
      path: "freightPerUnit",
    });
  }
  // Lead time
  const lead = parseLeadTime(q.leadTime.value);
  if (!lead.ok)
    flags.push({
      code: "lead_time_vague",
      severity: "review",
      message:
        lead.reason === "empty"
          ? "No lead time is stated."
          : `The lead time "${q.leadTime.value}" is vague.`,
      path: "leadTimeDays",
    });
  else if (lead.range)
    flags.push({
      code: "lead_time_range",
      severity: "info",
      message: `Lead time is a range; the longer end (${lead.days} days) is used.`,
      path: "leadTimeDays",
    });
  // Validity
  const valid = q.validUntil.value
    ? parseDate(q.validUntil.value, { order: ctx.settings.dateOrder })
    : null;
  const validUntil = valid?.ok ? valid.date : null;
  if (validUntil && asOf && validUntil < asOf) {
    flags.push({
      code: "quote_expired",
      severity: "review",
      message: `The quote expired on ${validUntil}, before the request date.`,
      path: "validUntil",
    });
  }
  return {
    documentId: doc.documentId,
    name,
    currency,
    rate,
    freightTotal,
    freightKnown,
    leadTimeDays: lead.ok ? lead.days : null,
    validUntil,
    exclusions: q.exclusions.value ?? "",
    lines: q.lines,
    flags,
    sources: fieldSources({
      supplier: q.supplierName,
      currency: q.currency,
      freightPerUnit: q.freight,
      leadTimeDays: q.leadTime,
      validUntil: q.validUntil,
      exclusions: q.exclusions,
    }),
  };
}

/** Picks the supplier's lines for a requested item: same code, or (with a flag) best description match. */
function matchLines(
  supplier: Supplier,
  line: RequestLine,
): { lines: QuoteLine[]; viaDescription: boolean } {
  const code = normalizeKey(line.code);
  const byCode = supplier.lines.filter(
    (l) => l.itemCode.value && normalizeKey(l.itemCode.value) === code,
  );
  if (byCode.length) return { lines: byCode, viaDescription: false };
  const want = tokens(line.description);
  const scored = supplier.lines
    .map((l) => {
      const have = tokens(l.description.value ?? "");
      const overlap = [...want].filter((t) => have.has(t)).length / Math.max(1, want.size);
      return { l, overlap };
    })
    .filter((s) => s.overlap >= 0.6);
  if (!scored.length) return { lines: [], viaDescription: true };
  const best = Math.max(...scored.map((s) => s.overlap));
  const top = scored.filter((s) => s.overlap === best);
  const descriptions = new Set(top.map((s) => normalizeText(s.l.description.value ?? "")));
  return { lines: descriptions.size === 1 ? top.map((s) => s.l) : [], viaDescription: true };
}

/** Builds every grid cell: requested item × quantity tier × supplier. */
export const compareQuotes: CheckDefinition<Ctx, Cell> = {
  id: "compare-quotes",
  run(ctx) {
    const units = unitTable(ctx);
    const base = ctx.settings.currency;
    const request = parseRequest(ctx, units);
    const suppliers = ctx.extracted.quote
      .map((d) => parseSupplier(ctx, d, request.asOf))
      .filter((s): s is Supplier => s !== null);
    const runFlags: Flag[] = [...request.flags];
    if (suppliers.length === 0)
      runFlags.push({
        code: "no_quotes",
        severity: "block",
        message: "No supplier quote could be read.",
      });
    const maxTiers = Math.max(0, ...request.lines.map((l) => l.tiers.length));
    const tierTotals = Array.from({ length: maxTiers }, (_, i) =>
      request.lines.reduce((n, l) => n + (l.tiers[i] ?? 0), 0),
    );
    const items: ItemDraft<Cell>[] = [];

    for (const line of request.lines) {
      line.tiers.forEach((tierQty, tierIndex) => {
        for (const supplier of suppliers) {
          const flags: Flag[] = [...line.flags, ...supplier.flags];
          const matched = matchLines(supplier, line);
          if (matched.lines.length && matched.viaDescription) {
            flags.push({
              code: "low_confidence_match",
              severity: "review",
              message: "Matched to the request by description only; check it is the same item.",
              path: "line",
            });
          }
          let chosen: QuoteLine | undefined;
          let quotedUnit: UnitParse | null = null;
          for (const ql of matched.lines) {
            const u = parseUnit(ql.unit.value, units);
            const qty = Number((ql.quantity.value ?? "").replace(/[^\d.]/g, ""));
            if (!u.ok || !line.unit || !Number.isFinite(qty) || qty <= 0) continue;
            if (u.unit.base !== line.unit.base) continue;
            if ((qty * u.unit.factor) / line.unit.factor === tierQty) {
              chosen = ql;
              quotedUnit = u.unit;
              break;
            }
          }
          let quotedPrice: Money | null = null;
          let unitPrice: PreciseMoney | null = null;
          if (!matched.lines.length) {
            flags.push({
              code: "not_quoted",
              severity: "review",
              message: `${supplier.name} did not quote this item.`,
              path: "unitPrice",
            });
          } else if (!chosen) {
            const unclear = matched.lines.find((ql) => !parseUnit(ql.unit.value, units).ok);
            if (unclear) {
              const result = parseUnit(unclear.unit.value, units);
              const reason =
                !result.ok && result.reason === "pack_size_missing"
                  ? "pack_size_missing"
                  : "unit_ambiguous";
              flags.push({
                code: reason,
                severity: "block",
                message:
                  reason === "pack_size_missing"
                    ? `The pack size for "${unclear.unit.value}" is not stated.`
                    : `The quoted unit "${unclear.unit.value ?? ""}" is not clear.`,
                path: "quotedUnit",
              });
            } else if (
              matched.lines.some((ql) => {
                const u = parseUnit(ql.unit.value, units);
                return u.ok && line.unit && u.unit.base !== line.unit.base;
              })
            ) {
              flags.push({
                code: "unit_mismatch",
                severity: "block",
                message: "The quote uses a unit that cannot be converted to the requested unit.",
                path: "quotedUnit",
              });
            } else {
              flags.push({
                code: "tier_not_quoted",
                severity: "review",
                message: `${supplier.name} did not quote ${tierQty} ${line.unitText}.`,
                path: "unitPrice",
              });
            }
          }
          if (chosen && quotedUnit && line.unit && supplier.currency) {
            flags.push(
              ...flagsForSourced(chosen.unitPrice, {
                path: "quotedPrice",
                label: "quoted price",
                critical: true,
              }),
            );
            const parsed = chosen.unitPrice.value
              ? parseAmount(chosen.unitPrice.value, supplier.currency)
              : null;
            if (parsed?.ok) {
              quotedPrice = { amountMinor: parsed.minor, currency: supplier.currency };
              if (supplier.rate) {
                // Price per requested unit, in the base currency: price × requested factor ÷ quoted factor × rate.
                const perBase = dividePrecise(toPrecise(quotedPrice), quotedUnit.factor);
                unitPrice = multiplyPrecise(
                  multiplyPrecise(perBase, line.unit.factor),
                  supplier.rate,
                  base,
                );
              }
            } else if (chosen.unitPrice.value) {
              flags.push({
                code: "parse_ambiguous",
                severity: "block",
                message: "The quoted price could not be read as an amount.",
                path: "quotedPrice",
              });
            }
          }
          const totalUnits = tierTotals[tierIndex] ?? tierQty;
          const freightPerUnit =
            supplier.freightTotal && totalUnits > 0
              ? dividePrecise(supplier.freightTotal, totalUnits)
              : null;
          const landedUnitCost =
            unitPrice && freightPerUnit ? addPrecise(unitPrice, freightPerUnit) : null;
          const chosenSources = chosen
            ? fieldSources({ quotedPrice: chosen.unitPrice, quotedUnit: chosen.unit })
            : {};
          items.push({
            kind: "quote_cell",
            key: `${normalizeKey(line.code)}|${tierQty}|${normalizeName(supplier.name)}`,
            data: {
              line: line.code,
              lineDescription: line.description,
              tier: `${tierQty.toLocaleString("en-US")} ${line.unitText}`,
              tierQty,
              requestedUnit: line.unitText,
              supplier: supplier.name,
              quotedPrice,
              quotedUnit: chosen?.unit.value ?? null,
              unitPrice,
              freightPerUnit,
              landedUnitCost,
              leadTimeDays: supplier.leadTimeDays,
              validUntil: supplier.validUntil,
              currency: supplier.currency,
              exclusions: supplier.exclusions,
            },
            fieldSources: { ...line.sources, ...supplier.sources, ...chosenSources },
            flags,
          });
        }
      });
    }
    return { items, flags: runFlags };
  },
};

export function summarize(ctx: Ctx, items: ItemDraft<Cell>[]): { summary: Summary; flags: Flag[] } {
  const request = ctx.extracted.request[0]?.data as VerifiedRequest | null | undefined;
  return {
    summary: {
      requestReference: request?.requestReference.value ?? null,
      baseCurrency: ctx.settings.currency,
      suppliers: new Set(items.map((i) => i.data.supplier)).size,
      lines: new Set(items.map((i) => i.data.line)).size,
      tiers: new Set(items.map((i) => `${i.data.line}|${i.data.tierQty}`)).size,
      cells: items.length,
      cellsNeedingReview: items.filter((i) => (i.flags ?? []).some((f) => f.severity !== "info"))
        .length,
    },
    flags: [],
  };
}
