import {
  arrayElement,
  type Flag,
  normalizeText,
  objectShape,
  type SourcedMeta,
  type SourceRef,
  type SourceStatus,
  sourcedRegistry,
  unwrapSchema,
} from "@kit/core";
import type { z } from "zod";
import type { PreparedDocument } from "./types";

interface Located {
  quote?: string | null;
  page?: number | null;
  row?: number | null;
  note?: string | null;
}

export interface VerificationStats {
  verified: number;
  unverified: number;
  missing: number;
  nullValues: number;
}

export interface VerificationResult {
  /** Same shape as the extraction schema, with sourced values turned into `Sourced<T>`. */
  data: unknown;
  /** One flag per field whose value or source needs a look (paths like "lines.3.amount"). */
  flags: Flag[];
  stats: VerificationStats;
}

function metaOf(schema: z.ZodType): SourcedMeta | undefined {
  return sourcedRegistry.get(schema as never) ?? sourcedRegistry.get(unwrapSchema(schema) as never);
}

// Grouped numbers ("1,284.50", "1 284,50"), or digit runs joined by . , / - (dates stay one token).
const numericToken = /\d{1,3}(?:[ ,.\u00a0]\d{3})+(?:[.,]\d+)?|\d+(?:[.,/-]\d+)*/g;
// The same without space-grouping, so "50 106,734.00" also yields "106,734.00".
const numericTokenNoSpace = /\d{1,3}(?:[,.]\d{3})+(?:[.,]\d+)?|\d+(?:[.,/-]\d+)*/g;
const digitsOnly = (s: string) => s.replace(/\D/g, "");

/** Whether the value is printed inside the quote (exact text, or the same number). */
export function valueInQuote(value: unknown, quote: string): boolean {
  if (value === null || value === undefined) return true;
  const v = normalizeText(String(value));
  const q = normalizeText(quote);
  if (!v) return true;
  // Numbers must match a whole printed number, so "10" does not match inside "14/10/2026".
  if (/^[-+(]?[\d.,\s]+\)?(\s*(cr|dr))?$/.test(v) && /\d/.test(v)) {
    const target = digitsOnly(v);
    const candidates = [...(q.match(numericToken) ?? []), ...(q.match(numericTokenNoSpace) ?? [])];
    return candidates.some((t) => digitsOnly(t) === target);
  }
  return q.includes(v);
}

/** Locates a model quote in the prepared document and decides the source and its status. */
export function locate(
  prepared: PreparedDocument,
  loc: Located,
  values: unknown[],
): { source: SourceRef | null; status: SourceStatus } {
  const quote = loc.quote?.trim() ?? "";
  const id = prepared.documentId;
  switch (prepared.type) {
    case "pdf": {
      if (!quote || !loc.page) return { source: null, status: "missing" };
      const source: SourceRef = { kind: "pdf", documentId: id, page: loc.page, quote };
      const valuesOk = values.every((v) => valueInQuote(v, quote));
      const pages = prepared.pages ?? [];
      const target = pages.find((p) => p.page === loc.page);
      const q = normalizeText(quote);
      if (target && !target.scanned && normalizeText(target.text).includes(q)) {
        return { source, status: valuesOk ? "verified" : "unverified" };
      }
      // The quote may be on another page than the model said.
      const other = pages.find((p) => !p.scanned && normalizeText(p.text).includes(q));
      if (other)
        return {
          source: { ...source, page: other.page },
          status: valuesOk ? "verified" : "unverified",
        };
      return { source, status: "unverified" };
    }
    case "image":
      if (!quote && !loc.page) return { source: null, status: "missing" };
      return {
        source: { kind: "image", documentId: id, page: loc.page ?? 1 },
        status: "unverified",
      };
    case "xlsx":
    case "csv": {
      if (!loc.row) return { source: null, status: "missing" };
      for (const sheet of prepared.sheets ?? []) {
        const row = sheet.rows.find((r) => r.row === loc.row);
        if (!row) continue;
        const rowText = row.cells.join(" | ");
        if (values.every((v) => valueInQuote(v, rowText))) {
          return {
            source: { kind: "sheet", documentId: id, sheet: sheet.name, row: row.row },
            status: "verified",
          };
        }
      }
      const firstSheet = prepared.sheets?.[0]?.name ?? "Sheet1";
      return {
        source: { kind: "sheet", documentId: id, sheet: firstSheet, row: loc.row },
        status: "unverified",
      };
    }
    case "text": {
      if (!quote) return { source: null, status: "missing" };
      const source: SourceRef = { kind: "text", documentId: id, quote };
      const found = normalizeText(prepared.text ?? "").includes(normalizeText(quote));
      return {
        source,
        status: found && values.every((v) => valueInQuote(v, quote)) ? "verified" : "unverified",
      };
    }
    default:
      return { source: null, status: "missing" };
  }
}

function fieldFlag(
  path: string,
  status: SourceStatus,
  critical: boolean,
  hasValue: boolean,
  note?: string | null,
): Flag | null {
  const severity = critical ? "block" : "review";
  if (!hasValue) {
    return {
      code: "value_missing",
      severity: critical ? "review" : "info",
      message: `No value found${note ? ` (${note})` : ""}.`,
      path,
    };
  }
  if (status === "missing")
    return {
      code: "source_missing",
      severity,
      message: "The value has no source in the document.",
      path,
    };
  if (status === "unverified") {
    return {
      code: "source_unverified",
      severity,
      message: "The value's source could not be verified automatically.",
      path,
    };
  }
  return null;
}

/**
 * Verify stage: code checks every quote against the prepared document and sets the source
 * status. The model never decides whether a source is verified.
 */
export function verifyExtraction(
  schema: z.ZodType,
  raw: unknown,
  prepared: PreparedDocument,
): VerificationResult {
  const flags: Flag[] = [];
  const stats: VerificationStats = { verified: 0, unverified: 0, missing: 0, nullValues: 0 };

  const count = (status: SourceStatus, hasValue: boolean) => {
    if (!hasValue) stats.nullValues++;
    else stats[status]++;
  };

  const walk = (s: z.ZodType, value: unknown, path: string): unknown => {
    if (value === null || value === undefined) return value;
    const meta = metaOf(s);
    if (meta) {
      const loc = value as Located & Record<string, unknown>;
      if (meta.kind === "scalar") {
        const hasValue = loc.value !== null && loc.value !== undefined && loc.value !== "";
        const checkValues = meta.verifyValues.includes("value") ? [loc.value] : [];
        const { source, status } = hasValue
          ? locate(prepared, loc, checkValues)
          : { source: null, status: "missing" as const };
        count(status, hasValue);
        const flag = fieldFlag(path, status, meta.critical, hasValue, loc.note);
        if (flag) flags.push(flag);
        return {
          value: hasValue ? loc.value : null,
          source,
          sourceStatus: hasValue ? status : "missing",
          ...(loc.note ? { note: loc.note } : {}),
        };
      }
      // Record: one quote shared by several fields; each field is checked against it.
      const shape = objectShape(s) ?? {};
      const fields = Object.keys(shape).filter(
        (k) => !["quote", "page", "row", "note"].includes(k),
      );
      const base = locate(prepared, loc, []);
      const out: Record<string, unknown> = {};
      for (const field of fields) {
        const v = loc[field];
        const hasValue = v !== null && v !== undefined && v !== "";
        let status: SourceStatus = base.status;
        if (hasValue && status === "verified" && meta.verifyValues.includes(field)) {
          const quoteText =
            base.source?.kind === "sheet"
              ? (prepared.sheets
                  ?.find((sh) => sh.name === (base.source as { sheet: string }).sheet)
                  ?.rows.find((r) => r.row === (base.source as { row: number }).row)
                  ?.cells.join(" | ") ?? "")
              : (loc.quote ?? "");
          if (!valueInQuote(v, quoteText)) status = "unverified";
        }
        count(status, hasValue);
        const flag = fieldFlag(`${path}.${field}`, status, meta.critical, hasValue, loc.note);
        if (flag) flags.push(flag);
        out[field] = {
          value: hasValue ? v : null,
          source: hasValue ? base.source : null,
          sourceStatus: hasValue ? status : "missing",
          ...(loc.note ? { note: loc.note } : {}),
        };
      }
      return out;
    }
    const element = arrayElement(s);
    if (element && Array.isArray(value))
      return value.map((v, i) => walk(element, v, path ? `${path}.${i}` : String(i)));
    const shape = objectShape(s);
    if (shape && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = shape[k] ? walk(shape[k] as z.ZodType, v, path ? `${path}.${k}` : k) : v;
      }
      return out;
    }
    return value;
  };

  return { data: walk(schema, raw, ""), flags, stats };
}
