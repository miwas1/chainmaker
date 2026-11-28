import {
  type ExportColumn,
  type ExportDefinition,
  formatPrecise,
  getPath,
  type Item,
  type Money,
  moneyToDecimal,
  type PreciseMoney,
  unresolved,
} from "@kit/core";
import { utils as xlsxUtils, write as xlsxWrite } from "xlsx";

export interface RenderedExport {
  bytes: Uint8Array;
  contentType: string;
  extension: string;
}

/** Grid layout for comparison workbooks (mirrors the manifest's compare panel). */
export interface PivotSpec {
  rows: string;
  columns: string;
  value: string;
  groupBy?: string;
  /** Labels for item paths, for sheet headers. */
  labels?: Record<string, string>;
}

function isMoney(v: unknown): v is Money {
  return !!v && typeof v === "object" && "amountMinor" in v && "currency" in v;
}

function isPrecise(v: unknown): v is PreciseMoney {
  return !!v && typeof v === "object" && "amountMicros" in v && "currency" in v;
}

function isQuantity(v: unknown): v is { qty: number; unit: string } {
  return !!v && typeof v === "object" && "qty" in v && "unit" in v;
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
  if (isMoney(value)) return moneyToDecimal(value);
  if (isPrecise(value)) return formatPrecise(value, 4).replace(/,/g, "");
  if (isQuantity(value)) return `${value.qty} ${value.unit}`;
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

/** Spreadsheet cell: numbers for amounts (presentation only), safe text otherwise. */
function sheetCell(item: Item, column: ExportColumn): string | number {
  const value = column.path === "flags" ? null : getPath(item, column.path);
  if (isMoney(value)) return Number(moneyToDecimal(value));
  if (isPrecise(value)) return Number(formatPrecise(value, 4).replace(/,/g, ""));
  if (typeof value === "number") return value;
  return safeCell(cellValue(item, column));
}

function pivotRows(items: Item[], pivot: PivotSpec): (string | number)[][] {
  const rows: (string | number)[][] = [];
  const text = (item: Item, path: string) => {
    const v = getPath(item, path);
    return v === null || v === undefined ? "" : String(v);
  };
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const g = pivot.groupBy ? text(item, pivot.groupBy) : "";
    groups.set(g, [...(groups.get(g) ?? []), item]);
  }
  for (const [group, groupItems] of groups) {
    const rowKeys = [...new Set(groupItems.map((i) => text(i, pivot.rows)))];
    const colKeys = [...new Set(groupItems.map((i) => text(i, pivot.columns)))];
    if (group) rows.push([group]);
    rows.push([pivot.labels?.[pivot.rows] ?? pivot.rows, ...colKeys]);
    for (const r of rowKeys) {
      rows.push([
        r,
        ...colKeys.map((c) => {
          const item = groupItems.find(
            (i) => text(i, pivot.rows) === r && text(i, pivot.columns) === c,
          );
          return item ? sheetCell(item, { path: pivot.value, header: "" }) : "";
        }),
      ]);
    }
    rows.push([]);
  }
  return rows;
}

/** Workbook: an optional comparison sheet (pivot) and a details sheet with every column. */
export function renderXlsx(
  def: ExportDefinition,
  items: Item[],
  columns: ExportColumn[] = def.columns ?? [],
  pivot?: PivotSpec,
): RenderedExport {
  const included = exportableItems(def, items);
  const wb = xlsxUtils.book_new();
  if (pivot) {
    xlsxUtils.book_append_sheet(
      wb,
      xlsxUtils.aoa_to_sheet(pivotRows(included, pivot)),
      "Comparison",
    );
  }
  const details = [
    columns.map((c) => c.header),
    ...included.map((item) =>
      columns.map((c) => (c.path === "flags" ? cellValue(item, c) : sheetCell(item, c))),
    ),
  ];
  xlsxUtils.book_append_sheet(wb, xlsxUtils.aoa_to_sheet(details), "Details");
  const out = xlsxWrite(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return {
    bytes: new Uint8Array(out),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  };
}

export function renderExport(
  def: ExportDefinition,
  items: Item[],
  columns: ExportColumn[] = def.columns ?? [],
  pivot?: PivotSpec,
): RenderedExport {
  if (def.format === "csv") return renderCsv(def, items, columns);
  return renderXlsx(def, items, columns, def.pivot ? pivot : undefined);
}
