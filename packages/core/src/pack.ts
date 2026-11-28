import type { z } from "zod";
import type { DateOrder } from "./dates";
import type { Flag, Item, ItemDraft } from "./items";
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

/**
 * How the run arrived. For email runs, the sender comes from the message headers (checked
 * against the org's allowlist), never from model output.
 * @provisional
 */
export interface RunInfo {
  channel: "upload" | "email" | "replay";
  email: { from: string; fromName: string | null; subject: string | null } | null;
}

/** @provisional */
export interface MatchCandidate {
  /** Stable id the model answers with, e.g. the reference row key. */
  id: string;
  /** What the model sees for this candidate, e.g. "SKU-1 Cable tie 300mm black, box of 100". */
  text: string;
  source?: SourceRef;
}

/** @provisional */
export interface MatchRequest {
  /** Short label for logs and recordings, e.g. "sku". Never document text. */
  purpose: string;
  /** What is being matched, as printed. */
  query: string;
  /** Retrieved by code (best first). The model may pick only from these. */
  candidates: MatchCandidate[];
  tier?: TierName;
}

/**
 * `matched`: the model picked a candidate with high confidence. `low_confidence`: it picked one
 * but was not sure; checks raise `low_confidence_match`. `abstained`: none fits.
 * `no_candidates`: code found nothing to offer, so no model call was made.
 * @provisional
 */
export interface MatchResult {
  status: "matched" | "low_confidence" | "abstained" | "no_candidates";
  id: string | null;
  source: SourceRef | null;
  reason: string | null;
}

export type MatchFn = (request: MatchRequest) => Promise<MatchResult>;

export interface CheckContext<
  I extends InputsMap = InputsMap,
  R extends ReferenceMap = ReferenceMap,
> {
  extracted: ExtractedOf<I>;
  reference: ReferenceOf<R>;
  settings: CheckSettings;
  /** @provisional */
  run: RunInfo;
  /** Model-assisted matching: code retrieves candidates, the model picks one or abstains. @provisional */
  match: MatchFn;
}

/** A reference row a pack's `learn` hook adds or replaces (by key) after an approval. @provisional */
export interface LearnedRow<Set extends string = string> {
  set: Set;
  row: Record<string, unknown>;
}

/** @provisional */
export interface ReviseArgs<R extends ReferenceMap = ReferenceMap> {
  item: Item;
  /** Paths the reviewer set in this edit. */
  changed: string[];
  reference: ReferenceOf<R>;
  settings: CheckSettings;
}

/** @provisional */
export interface LearnArgs<R extends ReferenceMap = ReferenceMap> {
  /** The approved item as it stands after review. */
  item: Item;
  /** The reviewer's edits to this item, oldest first. */
  corrections: { path: string; before: unknown; after: unknown }[];
  reference: ReferenceOf<R>;
  run: RunInfo;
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
  /** Derived columns only: add the kind, review status and flags columns (default true). @provisional */
  reviewColumns?: boolean;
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
    /**
     * Called after a reviewer edits an item, with the edited paths already applied and the
     * flags on them resolved. Recomputes fields derived from the edited ones (e.g. quantity in
     * selling units after the SKU changes) and returns the item's data and full flag list.
     * @provisional
     */
    revise?(args: ReviseArgs<R>): { data: D; flags: Flag[] };
  };
  ui: UiManifest;
  exports: ExportDefinition[];
  /**
   * Email intake: which input kind receives the message body (as a text document with the
   * From, Date and Subject lines on top) and which receives attachments.
   * @provisional
   */
  intake?: { email?: { body: keyof I & string; attachments: keyof I & string } };
  /**
   * Called once per item the reviewer edited or confirmed (resolved a flag on) when a run is
   * approved. Returned rows are validated against the
   * set's row schema and upserted by key into a new version of that reference set, e.g. a
   * customer part-number alias learned from a corrected SKU match.
   * @provisional
   */
  learn?(args: LearnArgs<R>): LearnedRow<keyof R & string>[];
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
  // Import layouts (e.g. a draft order for an ERP) want the table columns only.
  if (def.reviewColumns === false) return fromTable;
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
  for (const [role, kind] of Object.entries(pack.intake?.email ?? {})) {
    if (!pack.inputs[kind as string])
      problems.push(`intake.email.${role} "${String(kind)}" is not an input of the pack`);
  }
  if (problems.length > 0) {
    throw new Error(`Invalid pack "${pack.id}":\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return pack;
}
