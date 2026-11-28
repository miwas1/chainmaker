import { z } from "zod";

/** Where a value came from. Code, not the model, decides whether it is verified. */
export type SourceRef =
  | { kind: "pdf"; documentId: string; page: number; quote: string }
  | { kind: "sheet"; documentId: string; sheet: string; row: number; column?: string }
  | { kind: "text"; documentId: string; quote: string }
  | { kind: "image"; documentId: string; page?: number; region?: [number, number, number, number] }
  | { kind: "reference"; setId: string; rowId: string; rowNumber?: number };

export const SourceRefSchema: z.ZodType<SourceRef> = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pdf"),
    documentId: z.string(),
    page: z.number().int(),
    quote: z.string(),
  }),
  z.object({
    kind: z.literal("sheet"),
    documentId: z.string(),
    sheet: z.string(),
    row: z.number().int(),
    column: z.string().optional(),
  }),
  z.object({ kind: z.literal("text"), documentId: z.string(), quote: z.string() }),
  z.object({
    kind: z.literal("image"),
    documentId: z.string(),
    page: z.number().int().optional(),
    region: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  }),
  z.object({
    kind: z.literal("reference"),
    setId: z.string(),
    rowId: z.string(),
    rowNumber: z.number().int().optional(),
  }),
]);

export type SourceStatus = "verified" | "unverified" | "missing";

/** A value with its provenance. `value: null` means "not found" or "not sure". */
export interface Sourced<T> {
  value: T | null;
  source: SourceRef | null;
  sourceStatus: SourceStatus;
  /** Why the value is null or uncertain, in a few words. */
  note?: string;
}

/** Locator fields the model fills next to every sourced value or record. */
const locatorShape = {
  quote: z
    .string()
    .nullable()
    .describe("Short verbatim snippet copied from the document that shows the value(s)"),
  page: z
    .number()
    .int()
    .positive()
    .nullable()
    .describe("1-based page number of the quote (PDFs and images)"),
  row: z
    .number()
    .int()
    .positive()
    .nullable()
    .describe("Row number as given in the input (spreadsheets)"),
  note: z
    .string()
    .nullable()
    .optional()
    .describe("Why a value is null or uncertain, in a few words"),
};

export const LOCATOR_KEYS = ["quote", "page", "row", "note"] as const;

export interface SourcedOptions {
  /**
   * Critical fields (amounts, quantities, units) raise missing or unverified sources from
   * `review` to `block`.
   */
  critical?: boolean;
  /**
   * Also check that the value itself appears in the quote. Default true for strings, false
   * for enums, numbers and booleans.
   */
  verifyValue?: boolean;
}

export interface SourcedMeta {
  kind: "scalar" | "record";
  critical: boolean;
  /** Field names (records) or "value" (scalars) whose text must appear in the quote. */
  verifyValues: string[];
}

/** Marks schemas created by `sourced()` / `sourcedRecord()` so the kit can find them. */
export const sourcedRegistry = z.registry<SourcedMeta>();

declare const SOURCED: unique symbol;
declare const SOURCED_RECORD: unique symbol;
/** Type-level brands so `Verified<T>` can map model output to `Sourced` values. */
export type SourcedBrand = { readonly [SOURCED]: true };
export type SourcedRecordBrand = { readonly [SOURCED_RECORD]: true };

function isStringLike(schema: z.ZodType): boolean {
  const type = (schema as { _zod: { def: { type: string } } })._zod.def.type;
  return type === "string";
}

/**
 * A single extracted value with its own quote and page. Packs write `sourced(z.string())`.
 * The model returns `{ value, quote, page, row, note }`; verification turns it into
 * `Sourced<T>`.
 */
export function sourced<T extends z.ZodType>(inner: T, options: SourcedOptions = {}) {
  const schema = z.object({ value: inner.nullable(), ...locatorShape });
  const verify = options.verifyValue ?? isStringLike(inner);
  sourcedRegistry.add(schema, {
    kind: "scalar",
    critical: options.critical ?? false,
    verifyValues: verify ? ["value"] : [],
  });
  return schema as unknown as z.ZodType<
    z.output<typeof schema> & SourcedBrand,
    z.input<typeof schema>
  >;
}

/**
 * A group of values printed together (one statement line, one order line) sharing one quote.
 * Each field is verified against that quote. Cheaper for the model than a quote per field.
 */
export function sourcedRecord<S extends Record<string, z.ZodType>>(
  fields: S,
  options: SourcedOptions & { verifyFields?: (keyof S & string)[] } = {},
) {
  const nullable = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, v.nullable()]),
  ) as { [K in keyof S]: z.ZodNullable<S[K]> };
  const schema = z.object({ ...nullable, ...locatorShape });
  const verifyValues =
    options.verifyFields ?? Object.keys(fields).filter((k) => isStringLike(fields[k] as z.ZodType));
  sourcedRegistry.add(schema, {
    kind: "record",
    critical: options.critical ?? false,
    verifyValues,
  });
  return schema as unknown as z.ZodType<
    z.output<typeof schema> & SourcedRecordBrand,
    z.input<typeof schema>
  >;
}

type LocatorKey = (typeof LOCATOR_KEYS)[number];

/** Maps a model-facing extraction type to its verified form (sourced values become `Sourced`). */
export type Verified<T> = T extends SourcedBrand & { value: infer V }
  ? Sourced<NonNullable<V>>
  : T extends SourcedRecordBrand
    ? { [K in Exclude<keyof T, LocatorKey | typeof SOURCED_RECORD>]: Sourced<NonNullable<T[K]>> }
    : T extends (infer E)[]
      ? Verified<E>[]
      : T extends object
        ? { [K in keyof T]: Verified<T[K]> }
        : T;

/** A `Sourced<T>` built in code (e.g. from reference data), already verified. */
export function sourcedFrom<T>(value: T | null, source: SourceRef | null): Sourced<T> {
  return { value, source, sourceStatus: source ? "verified" : "missing" };
}
