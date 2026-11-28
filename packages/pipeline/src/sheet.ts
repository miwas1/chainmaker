import { normalizeKey } from "@kit/core";
import * as XLSX from "xlsx";
import type { PreparedSheet } from "./types";

/** Parses XLSX or CSV in code (never as an image). Keeps sheet names and 1-based row numbers. */
export function parseSheets(bytes: Uint8Array, type: "xlsx" | "csv"): PreparedSheet[] {
  const workbook =
    type === "csv"
      ? XLSX.read(new TextDecoder().decode(bytes).replace(/^﻿/, ""), { type: "string", raw: true })
      : XLSX.read(bytes, { type: "array", cellDates: false });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet?.["!ref"]) return { name, rows: [] };
    const start = XLSX.utils.decode_range(sheet["!ref"]).s.r;
    const grid = XLSX.utils.sheet_to_json<string[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    });
    const rows = grid
      .map((cells, index) => ({
        row: start + index + 1,
        cells: cells.map((c) => String(c ?? "").trim()),
      }))
      .filter((r) => r.cells.some((c) => c !== ""));
    return { name, rows };
  });
}

/** Spreadsheet as text for the model, with row numbers it can cite. */
export function sheetsToText(filename: string, sheets: PreparedSheet[]): string {
  const lines = [`Spreadsheet: ${filename}`];
  for (const sheet of sheets) {
    lines.push(`Sheet: ${sheet.name}`);
    for (const r of sheet.rows) lines.push(`Row ${r.row}: ${r.cells.join(" | ")}`);
  }
  return lines.join("\n");
}

export interface MappedRows {
  header: { row: number; cells: string[] } | null;
  missingColumns: string[];
  rows: { row: number; values: Record<string, string> }[];
}

/**
 * Maps rows to fields using header aliases. The header is the first row that matches at least
 * half of the fields.
 */
export function mapRowsByHeader(
  sheet: PreparedSheet,
  columns: Record<string, string[]>,
): MappedRows {
  const fields = Object.keys(columns);
  const aliasIndex = (cells: string[]) => {
    const found: Record<string, number> = {};
    cells.forEach((cell, i) => {
      const norm = normalizeKey(cell);
      for (const field of fields) {
        const aliases = [field, ...(columns[field] ?? [])].map(normalizeKey);
        if (found[field] === undefined && aliases.includes(norm)) found[field] = i;
      }
    });
    return found;
  };
  for (const [index, candidate] of sheet.rows.entries()) {
    const found = aliasIndex(candidate.cells);
    if (Object.keys(found).length * 2 < fields.length) continue;
    const missingColumns = fields.filter((f) => found[f] === undefined);
    const rows = sheet.rows.slice(index + 1).map((r) => ({
      row: r.row,
      values: Object.fromEntries(
        Object.entries(found).map(([field, col]) => [field, r.cells[col] ?? ""]),
      ),
    }));
    return { header: candidate, missingColumns, rows };
  }
  return { header: null, missingColumns: fields, rows: [] };
}
