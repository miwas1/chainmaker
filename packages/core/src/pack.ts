import type { z } from "zod";
import type { DateOrder } from "./dates";
import type { Flag, ItemDraft } from "./items";
import { schemaHasPath } from "./schema-path";
import type { SourceRef, Verified } from "./sources";
import { humanize, manifestProblems, primaryTableColumns, type UiManifest } from "./ui";

/** Document types the kit can prepare. */
export type DocType = "pdf" | "image" | "xlsx" | "csv" | "text";

/** Model tier names (mirrors @kit/llm; core has no dependency on it). */
export type TierName = "fast" | "balanced" | "deep";

export interface InputDefinition<S extends z.ZodType = z.ZodType> {
  label: string;
  accept: DocType[];
  many?: boolean;
  extract: {
    schema: S;
    /** Pack prompt; the kit preamble is added in front of it. */
    prompt: string;
    tier: TierName;
  };
}

export interface ReferenceDefinition<Row = Record<string, unknown>> {
  label: string;
  rowSchema: z.ZodType<Row>;
  /** Accepted header names per field, matched case- and punctuation-insensitively. */
  columns: Record<string, string[]>;
  key: (row: Row) => string;
  /** Defaults to `normalizeKey`. */
  normalizeKey?: (key: string) => string;
  importFrom: ("csv" | "xlsx")[];
}

export interface ReferenceRow<Row> {
  id: string;
  rowNumber: number;
  key: string;
  normKey: string;
  data: Row;
}

/** Read access to the active version of one reference set. */
export interface ReferenceAccessor<Row> {
  setId: string;
  version: number;
  all(): ReferenceRow<Row>[];
  byKey(key: string): ReferenceRow<Row>[];
  byNormalizedKey(key: string): ReferenceRow<Row>[];
  /** Keyword search over the row data, best first. */
  search(text: string, limit?: number): ReferenceRow<Row>[];
  source(row: ReferenceRow<Row>): SourceRef;
}

export interface ExtractedDocument<V> {
  documentId: string;
  filename: string;
  inputKind: string;
  /** Null when the document could not be read or extraction failed. */
  data: V | null;
  flags: Flag[];
}

/** Org settings a check may read. */
export interface CheckSettings {
  currency: string;
  dateOrder?: DateOrder;
  locale: string;
}

type InputsMap = Record<string, InputDefinition>;
// biome-ignore lint/suspicious/noExplicitAny: row types vary per reference set; each pack narrows them.
type ReferenceMap = Record<string, ReferenceDefinition<any>>;

export type ExtractedOf<I extends InputsMap> = {
  [K in keyof I]: ExtractedDocument<Verified<z.output<I[K]["extract"]["schema"]>>>[];
};

export type ReferenceOf<R extends ReferenceMap> = {
  [K in keyof R]: ReferenceAccessor<z.output<R[K]["rowSchema"]>>;
};

export interface CheckContext<
  I extends InputsMap = InputsMap,
  R extends ReferenceMap = ReferenceMap,
> {
  extracted: ExtractedOf<I>;
  reference: ReferenceOf<R>;
  settings: CheckSettings;
}

export interface CheckOutput<D = unknown> {
  items?: ItemDraft<D>[];
  /** Run-level flags (not tied to one item). */
  flags?: Flag[];
}

export interface CheckDefinition<C = CheckContext, D = unknown> {
  id: string;
  // Method syntax so a pack's narrowly typed checks fit the generic AnyPack.
  run(ctx: C): CheckOutput<D> | Promise<CheckOutput<D>>;
}

export interface SummaryResult<S> {
  summary: S;
  flags?: Flag[];
}

export interface ExportColumn {
  /** Dotted path into the item (`kind`, `status`, `data.<field>`, `flags`). */
  path: string;
  header: string;
  format?: "text" | "money" | "date" | "number" | "flags";
}

export interface ExportDefinition {
  id: string;
  label: string;
  format: "csv" | "xlsx";
  /** Items with these statuses are exported. Default: approved and edited. */
  statuses?: ("approved" | "edited" | "proposed" | "rejected")[];
  /** XLSX only: add a comparison sheet laid out like the manifest's compare panel. */
  pivot?: boolean;
  /**
   * Columns in order. When omitted, they follow the review table in the UI manifest (plus
   * review status and flags), so a field added to the manifest also appears in the export.
   */
  columns?: ExportColumn[];
}

export interface PackDefinition<
  I extends InputsMap = InputsMap,
  R extends ReferenceMap = ReferenceMap,
  D = unknown,
  S = unknown,
> {
  id: string;
  name: string;
  version: string;
  inputs: I;
  reference: R;
  checks: CheckDefinition<CheckContext<I, R>, D>[];
  result: {
    kinds: readonly string[];
    itemSchema: z.ZodType<D>;
    summarySchema: z.ZodType<S>;
    summarize(ctx: CheckContext<I, R>, items: ItemDraft<D>[]): SummaryResult<S>;
  };
  ui: UiManifest;
  exports: ExportDefinition[];
}

/** Export columns: declared ones, or the review table's columns plus status and flags. */
export function exportColumns(pack: AnyPack, def: ExportDefinition): ExportColumn[] {
  if (def.columns) return def.columns;
  const fields = pack.ui.fields;
  const fromTable = primaryTableColumns(pack.ui).map((c) => ({
    path: c.path === "kind" || c.path === "status" ? c.path : `data.${c.path}`,
    header: c.label ?? fields[c.path]?.label ?? (c.path === "kind" ? "Finding" : humanize(c.path)),
    format:
      c.format === "money" || c.format === "date" || c.format === "number" ? c.format : undefined,
  }));
  const kind = fromTable.some((c) => c.path === "kind")
    ? []
    : [{ path: "kind", header: "Finding" }];
  return [
    ...kind,
    ...fromTable,
    { path: "status", header: "Review status" },
    { path: "flags", header: "Flags", format: "flags" as const },
  ];
}

// biome-ignore lint/suspicious/noExplicitAny: kit code handles every pack generically.
export type AnyPack = PackDefinition<InputsMap, ReferenceMap, any, any>;

/**
 * Validates a pack at build time and fails loudly: unknown export paths, duplicate check ids,
 * empty kinds, missing reference keys.

 */
export function definePack<I extends InputsMap, R extends ReferenceMap, D, S>(
  pack: PackDefinition<I, R, D, S>,
): PackDefinition<I, R, D, S> {
  const problems: string[] = [];
  if (!/^[a-z][a-z0-9-]*$/.test(pack.id)) problems.push(`id "${pack.id}" must be a lowercase slug`);
  if (!/^\d+\.\d+\.\d+$/.test(pack.version))
    problems.push(`version "${pack.version}" must be semver`);
  if (Object.keys(pack.inputs).length === 0) problems.push("declare at least one input");
  if (pack.result.kinds.length === 0) problems.push("result.kinds must not be empty");
  const ids = new Set<string>();
  for (const check of pack.checks) {
    if (ids.has(check.id)) problems.push(`duplicate check id "${check.id}"`);
    ids.add(check.id);
  }
  for (const [name, ref] of Object.entries(pack.reference)) {
    if (typeof ref.key !== "function") problems.push(`reference "${name}" needs a key function`);
    if (Object.keys(ref.columns).length === 0)
      problems.push(`reference "${name}" needs column aliases`);
  }
  problems.push(
    ...manifestProblems(pack.ui, {
      inputs: Object.keys(pack.inputs),
      reference: Object.keys(pack.reference),
      kinds: pack.result.kinds,
      itemSchema: pack.result.itemSchema,
      summarySchema: pack.result.summarySchema,
    }),
  );
  for (const exp of pack.exports) {
    for (const col of exp.columns ?? []) {
      const [head, ...rest] = col.path.split(".");
      if (head === "kind" || head === "status" || head === "flags" || head === "id") continue;
      if (
        head !== "data" ||
        rest.length === 0 ||
        !schemaHasPath(pack.result.itemSchema, rest.join("."))
      ) {
        problems.push(`export "${exp.id}" column "${col.path}" is not a path in the item schema`);
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`Invalid pack "${pack.id}":\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return pack;
}
