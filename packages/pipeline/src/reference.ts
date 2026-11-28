import {
  normalizeKey,
  normalizeText,
  type ReferenceAccessor,
  type ReferenceDefinition,
  type ReferenceRow,
} from "@kit/core";
import { mapRowsByHeader } from "./sheet";
import type { PreparedDocument } from "./types";

export interface ImportedRow<Row> {
  rowNumber: number;
  key: string;
  normKey: string;
  data: Row;
}

export interface ReferenceImport<Row> {
  rows: ImportedRow<Row>[];
  /** Rows that failed validation, by row number. Never contains cell contents. */
  errors: { row: number; message: string }[];
  /** Set when the import cannot proceed (no header, required columns missing, unreadable). */
  fatal?: string;
}

/** Parses an uploaded CSV/XLSX into validated reference rows using the pack's column aliases. */
export function importReference<Row>(
  def: ReferenceDefinition<Row>,
  prepared: PreparedDocument,
): ReferenceImport<Row> {
  if (prepared.problems.length > 0)
    return { rows: [], errors: [], fatal: prepared.problems[0]?.message };
  if (prepared.type !== "csv" && prepared.type !== "xlsx")
    return { rows: [], errors: [], fatal: "Upload a CSV or XLSX file." };
  const sheet = prepared.sheets?.find((s) => s.rows.length > 0);
  if (!sheet) return { rows: [], errors: [], fatal: "The file has no rows." };
  const mapped = mapRowsByHeader(sheet, def.columns);
  if (!mapped.header)
    return {
      rows: [],
      errors: [],
      fatal: "No header row with the expected column names was found.",
    };
  const normalize = def.normalizeKey ?? normalizeKey;
  const rows: ImportedRow<Row>[] = [];
  const errors: { row: number; message: string }[] = [];
  for (const r of mapped.rows) {
    if (Object.values(r.values).every((v) => v === "")) continue;
    const parsed = def.rowSchema.safeParse(r.values);
    if (!parsed.success) {
      errors.push({
        row: r.row,
        message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
      continue;
    }
    const key = def.key(parsed.data);
    rows.push({ rowNumber: r.row, key, normKey: normalize(key), data: parsed.data });
  }
  const required = mapped.missingColumns.filter((field) => {
    const fieldSchema = (
      def.rowSchema as unknown as {
        shape?: Record<string, { safeParse(v: unknown): { success: boolean } }>;
      }
    ).shape?.[field];
    return fieldSchema ? !fieldSchema.safeParse(undefined).success : true;
  });
  if (required.length > 0)
    return { rows: [], errors, fatal: `Missing required columns: ${required.join(", ")}.` };
  return { rows, errors };
}

const tokens = (s: string) =>
  normalizeText(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1);

/** In-memory accessor over the active version of a reference set (used by checks). */
export function createReferenceAccessor<Row>(args: {
  setId: string;
  version: number;
  rows: ReferenceRow<Row>[];
  normalize?: (key: string) => string;
}): ReferenceAccessor<Row> {
  const normalize = args.normalize ?? normalizeKey;
  const byKey = new Map<string, ReferenceRow<Row>[]>();
  const byNorm = new Map<string, ReferenceRow<Row>[]>();
  for (const row of args.rows) {
    byKey.set(row.key, [...(byKey.get(row.key) ?? []), row]);
    byNorm.set(row.normKey, [...(byNorm.get(row.normKey) ?? []), row]);
  }
  const index = args.rows.map((row) => ({ row, terms: new Set(tokens(JSON.stringify(row.data))) }));
  return {
    setId: args.setId,
    version: args.version,
    all: () => args.rows,
    byKey: (key) => byKey.get(key) ?? [],
    byNormalizedKey: (key) => byNorm.get(normalize(key)) ?? [],
    search(text, limit = 10) {
      const q = tokens(text);
      if (q.length === 0) return [];
      return index
        .map(({ row, terms }) => ({ row, score: q.filter((t) => terms.has(t)).length / q.length }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((r) => r.row);
    },
    source: (row) => ({
      kind: "reference",
      setId: args.setId,
      rowId: row.id,
      rowNumber: row.rowNumber,
    }),
  };
}
