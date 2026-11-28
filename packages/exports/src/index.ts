import {
  type ExportColumn,
  type ExportDefinition,
  getPath,
  type Item,
  type Money,
  moneyToDecimal,
  unresolved,
} from "@kit/core";

export interface RenderedExport {
  bytes: Uint8Array;
  contentType: string;
  extension: string;
}

function isMoney(v: unknown): v is Money {
  return !!v && typeof v === "object" && "amountMinor" in v && "currency" in v;
}

/** Formats one cell from an item according to the column definition. */
export function cellValue(item: Item, column: ExportColumn): string {
  if (column.path === "flags" || column.format === "flags") {
    return unresolved(item.flags)
      .map((f) => f.code)
      .join("; ");
  }
  const value = getPath(item, column.path);
  if (value === null || value === undefined) return "";
  if (column.format === "money" || isMoney(value))
    return isMoney(value) ? moneyToDecimal(value) : String(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** Neutralises spreadsheet formula injection (=, +, @, and - not followed by a number). */
export function safeCell(value: string): string {
  if (/^[=+@\t\r]/.test(value) || /^-(?![\d.])/.test(value)) return `'${value}`;
  return value;
}

function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Items included in an export: approved and edited by default. */
export function exportableItems(def: ExportDefinition, items: Item[]): Item[] {
  const statuses = new Set(def.statuses ?? ["approved", "edited"]);
  return items.filter((i) => statuses.has(i.status));
}

/** RFC 4180 CSV with a UTF-8 BOM (so Excel opens it correctly) and CRLF line endings. */
export function renderCsv(
  def: ExportDefinition,
  items: Item[],
  columns: ExportColumn[] = def.columns ?? [],
): RenderedExport {
  const rows = [
    columns.map((c) => csvEscape(c.header)).join(","),
    ...exportableItems(def, items).map((item) =>
      columns.map((c) => csvEscape(safeCell(cellValue(item, c)))).join(","),
    ),
  ];
  const text = `﻿${rows.join("\r\n")}\r\n`;
  return {
    bytes: new TextEncoder().encode(text),
    contentType: "text/csv; charset=utf-8",
    extension: "csv",
  };
}

/**
 * Renders an export. CSV now; XLSX arrives with product 2 (Phase 6).
 * @provisional
 */
export function renderExport(
  def: ExportDefinition,
  items: Item[],
  columns: ExportColumn[] = def.columns ?? [],
): RenderedExport {
  if (def.format === "csv") return renderCsv(def, items, columns);
  throw new Error(`Export format "${def.format}" is not supported yet`);
}
