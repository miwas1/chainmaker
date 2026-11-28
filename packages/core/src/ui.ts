import { z } from "zod";
import { arrayElement, objectShape, schemaAtPath, schemaType, unwrapSchema } from "./schema-path";

/**
 * The UI manifest: a plain, serialisable description of a product's interface. The kit's UI
 * renders every screen from it (docs/BUILD_SPEC.md, section 10).
 */

const Role = z.enum(["owner", "reviewer", "viewer"]);
const Format = z.enum([
  "text",
  "number",
  "money",
  "quantity",
  "date",
  "enum",
  "boolean",
  "longtext",
]);

const Column = z.object({
  /** Path into the item: a data field ("difference"), or "kind" / "status". */
  path: z.string(),
  label: z.string().optional(),
  format: Format.optional(),
  /** Highlight non-zero or negative values. */
  emphasis: z.enum(["nonzero", "negative"]).optional(),
  /** Editable in the review screen (default true for data fields). */
  editable: z.boolean().optional(),
});

export const PanelSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("summary"),
    title: z.string().optional(),
    fields: z.array(z.string()).min(1),
  }),
  z.object({
    type: z.literal("form"),
    title: z.string().optional(),
    /** `item` shows the active item's fields; `summary` shows run summary fields. */
    source: z.enum(["item", "summary"]),
    fields: z.array(z.string()).min(1),
  }),
  z.object({
    type: z.literal("table"),
    title: z.string().optional(),
    source: z.literal("items"),
    groupBy: z.string().optional(),
    kinds: z.array(z.string()).optional(),
    columns: z.array(Column).min(1),
  }),
  z.object({
    type: z.literal("compare"),
    title: z.string().optional(),
    /** Item field naming each grid row (e.g. the attribute or quantity tier). */
    rows: z.string(),
    /** Item field naming each grid column (e.g. the supplier). */
    columns: z.string(),
    /** Item field shown in each cell. */
    value: z.string(),
    format: Format.optional(),
    /** Item field that splits the grid into one grid per value (e.g. the requested item). */
    groupBy: z.string().optional(),
    /** Lower is better for this value: highlights the best cell per row. */
    best: z.enum(["min", "max"]).optional(),
  }),
  z.object({ type: z.literal("flags"), title: z.string().optional() }),
  z.object({
    type: z.literal("custom"),
    title: z.string().optional(),
    component: z.string(),
    props: z.record(z.string(), z.unknown()).optional(),
  }),
]);

export type Panel = z.infer<typeof PanelSchema>;
export type TableColumn = z.infer<typeof Column>;
export type FieldFormat = z.infer<typeof Format>;

export const UiManifestSchema = z.object({
  branding: z.object({
    name: z.string().min(1),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a hex colour like #0f766e"),
    logo: z.string().optional(),
    tagline: z.string().optional(),
  }),
  nav: z
    .array(
      z.object({
        view: z.enum(["runs", "intake", "reference", "usage", "settings", "billing", "replay"]),
        set: z.string().optional(),
        label: z.string().optional(),
        roles: z.array(Role).optional(),
      }),
    )
    .min(1),
  views: z.object({
    intake: z.object({
      title: z.string(),
      inputs: z.array(z.string()).min(1),
      reference: z.array(z.string()).default([]),
      help: z.string().optional(),
    }),
    runs: z.object({
      title: z.string().optional(),
      /** Run fields ("createdAt", "status", "documentCount") or "summary.<field>". */
      columns: z.array(z.string()).min(1),
    }),
    review: z.object({
      layout: z.enum(["split", "full"]).default("split"),
      panels: z.array(PanelSchema).min(1),
    }),
    reference: z
      .record(
        z.string(),
        z.object({ columns: z.array(z.string()).optional(), title: z.string().optional() }),
      )
      .default({}),
  }),
  /** Labels and format hints for item and summary fields, by path. */
  fields: z
    .record(z.string(), z.object({ label: z.string().optional(), format: Format.optional() }))
    .default({}),
});

export type UiManifestInput = z.input<typeof UiManifestSchema>;
export type UiManifest = z.output<typeof UiManifestSchema>;

/** Validates a manifest's shape. Paths are checked against the pack in `definePack`. */
export function defineUi(manifest: UiManifestInput): UiManifest {
  const parsed = UiManifestSchema.safeParse(manifest);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  - ui.${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid UI manifest:\n${problems}`);
  }
  return parsed.data;
}

// ---------- field descriptions for widgets ----------

export interface FieldMeta {
  path: string;
  label: string;
  format: FieldFormat | "json";
  nullable: boolean;
  enumValues?: string[];
}

const RUN_FIELDS = new Set([
  "id",
  "createdAt",
  "updatedAt",
  "status",
  "stage",
  "documentCount",
  "pageCount",
  "channel",
  "readyAt",
  "approvedAt",
  "reviewSeconds",
]);

export function humanize(path: string): string {
  const last = path.split(".").pop() ?? path;
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isNullable(schema: z.ZodType): boolean {
  return schema.safeParse(null).success;
}

/** Picks the widget format for a schema node: money and quantity are recognised by shape. */
export function formatOf(schema: z.ZodType): FieldMeta["format"] {
  const type = schemaType(schema);
  if (type === "string") return "text";
  if (type === "number" || type === "int" || type === "bigint") return "number";
  if (type === "boolean") return "boolean";
  if (type === "enum" || type === "literal") return "enum";
  const shape = objectShape(schema);
  if (shape && ("amountMinor" in shape || "amountMicros" in shape) && "currency" in shape)
    return "money";
  if (shape && "qty" in shape && "unit" in shape) return "quantity";
  return "json";
}

function enumValues(schema: z.ZodType): string[] | undefined {
  const inner = unwrapSchema(schema) as unknown as {
    options?: unknown[];
    _zod: { def: { type: string; values?: unknown[] } };
  };
  if (inner._zod.def.type === "enum" && Array.isArray(inner.options))
    return inner.options.map(String);
  if (inner._zod.def.type === "literal" && inner._zod.def.values)
    return inner._zod.def.values.map(String);
  return undefined;
}

/**
 * Describes the top-level fields of an object schema (and nested money/quantity objects as
 * single fields) for the UI: label, widget format, nullability and enum options.
 */
export function describeFields(
  schema: z.ZodType,
  hints: UiManifest["fields"] = {},
  prefix = "",
): Record<string, FieldMeta> {
  const shape = objectShape(schema);
  const out: Record<string, FieldMeta> = {};
  if (!shape) return out;
  for (const [key, child] of Object.entries(shape)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const format = formatOf(child);
    if (format === "json" && objectShape(child) && !arrayElement(child)) {
      Object.assign(out, describeFields(child, hints, path));
      continue;
    }
    const hint = hints[path];
    out[path] = {
      path,
      label: hint?.label ?? humanize(path),
      format: hint?.format ?? format,
      nullable: isNullable(child),
      enumValues: enumValues(child),
    };
  }
  return out;
}

// ---------- validation against the pack ----------

export interface ManifestContext {
  inputs: string[];
  reference: string[];
  kinds: readonly string[];
  itemSchema: z.ZodType;
  summarySchema: z.ZodType;
}

function itemPath(path: string, ctx: ManifestContext): boolean {
  if (path === "kind" || path === "status") return true;
  return schemaAtPath(ctx.itemSchema, path) !== null;
}

/** Every path in the manifest must exist in the pack. Returns readable problems. */
export function manifestProblems(ui: UiManifest, ctx: ManifestContext): string[] {
  const problems: string[] = [];
  const at = (where: string, path: string, what: string) =>
    problems.push(`ui.${where}: "${path}" is not ${what}`);
  ui.views.intake.inputs.forEach((k, i) => {
    if (!ctx.inputs.includes(k)) at(`views.intake.inputs[${i}]`, k, "an input of the pack");
  });
  ui.views.intake.reference.forEach((k, i) => {
    if (!ctx.reference.includes(k))
      at(`views.intake.reference[${i}]`, k, "a reference set of the pack");
  });
  ui.nav.forEach((n, i) => {
    if (n.view === "reference" && (!n.set || !ctx.reference.includes(n.set)))
      at(`nav[${i}].set`, n.set ?? "", "a reference set of the pack");
  });
  for (const set of Object.keys(ui.views.reference)) {
    if (!ctx.reference.includes(set))
      at(`views.reference.${set}`, set, "a reference set of the pack");
  }
  ui.views.runs.columns.forEach((c, i) => {
    if (c.startsWith("summary.")) {
      if (!schemaAtPath(ctx.summarySchema, c.slice(8)))
        at(`views.runs.columns[${i}]`, c, "a path in the summary schema");
    } else if (!RUN_FIELDS.has(c))
      at(`views.runs.columns[${i}]`, c, `a run field (${[...RUN_FIELDS].join(", ")})`);
  });
  ui.views.review.panels.forEach((panel, p) => {
    const where = `views.review.panels[${p}]`;
    switch (panel.type) {
      case "summary":
        panel.fields.forEach((f, i) => {
          if (!schemaAtPath(ctx.summarySchema, f))
            at(`${where}.fields[${i}]`, f, "a path in the summary schema");
        });
        break;
      case "form":
        panel.fields.forEach((f, i) => {
          const ok =
            panel.source === "summary" ? schemaAtPath(ctx.summarySchema, f) : itemPath(f, ctx);
          if (!ok) at(`${where}.fields[${i}]`, f, `a path in the ${panel.source} schema`);
        });
        break;
      case "table":
        panel.columns.forEach((c, i) => {
          if (!itemPath(c.path, ctx))
            at(`${where}.columns[${i}]`, c.path, "a path in the item schema");
        });
        if (panel.groupBy && !itemPath(panel.groupBy, ctx))
          at(`${where}.groupBy`, panel.groupBy, "a path in the item schema");
        panel.kinds?.forEach((k, i) => {
          if (!ctx.kinds.includes(k)) at(`${where}.kinds[${i}]`, k, "an item kind of the pack");
        });
        break;
      case "compare":
        for (const key of ["rows", "columns", "value", "groupBy"] as const) {
          const path = panel[key];
          if (path && !itemPath(path, ctx))
            at(`${where}.${key}`, path, "a path in the item schema");
        }
        break;
      default:
        break;
    }
  });
  for (const path of Object.keys(ui.fields)) {
    if (!itemPath(path, ctx) && !schemaAtPath(ctx.summarySchema, path))
      at(`fields`, path, "a path in the item or summary schema");
  }
  return problems;
}

/** The columns of the first items table panel (used to derive export columns). */
export function primaryTableColumns(ui: UiManifest): TableColumn[] {
  for (const panel of ui.views.review.panels) if (panel.type === "table") return panel.columns;
  return [];
}

// ---------- per-org overrides (section 10.4) ----------

const ColumnTweaks = z
  .object({
    hideColumns: z.array(z.string()).optional(),
    columnOrder: z.array(z.string()).optional(),
  })
  .strict();

export const UiOverridesSchema = z
  .object({
    branding: UiManifestSchema.shape.branding.partial().optional(),
    /** Relabel fields by path. */
    fields: z
      .record(z.string(), z.object({ label: z.string().min(1).max(60) }).strict())
      .optional(),
    /** Review table: hide or reorder columns, change grouping (null turns grouping off). */
    review: ColumnTweaks.extend({ groupBy: z.string().nullable().optional() }).strict().optional(),
    /** Runs queue: hide or reorder columns. */
    runs: ColumnTweaks.optional(),
  })
  .strict();

export type UiOverrides = z.infer<typeof UiOverridesSchema>;

function reorder<T>(list: T[], key: (t: T) => string, order: string[] | undefined): T[] {
  if (!order?.length) return list;
  const rank = new Map(order.map((k, i) => [k, i]));
  return [...list].sort(
    (a, b) => (rank.get(key(a)) ?? order.length) - (rank.get(key(b)) ?? order.length),
  );
}

/** Applies overrides to a copy of the manifest. Validation happens afterwards. */
export function applyUiOverrides(manifest: UiManifest, overrides: UiOverrides): UiManifest {
  const next: UiManifest = JSON.parse(JSON.stringify(manifest));
  if (overrides.branding) next.branding = { ...next.branding, ...overrides.branding };
  const labels = overrides.fields ?? {};
  for (const [path, { label }] of Object.entries(labels))
    next.fields[path] = { ...next.fields[path], label };
  next.views.review.panels = next.views.review.panels.map((panel) => {
    if (panel.type !== "table") return panel;
    const hidden = new Set(overrides.review?.hideColumns ?? []);
    const columns = reorder(
      panel.columns
        .filter((c) => !hidden.has(c.path))
        .map((c) => (labels[c.path] ? { ...c, label: labels[c.path]?.label } : c)),
      (c) => c.path,
      overrides.review?.columnOrder,
    );
    const groupBy =
      overrides.review?.groupBy === null ? undefined : (overrides.review?.groupBy ?? panel.groupBy);
    return { ...panel, columns, groupBy };
  });
  if (overrides.runs) {
    const hidden = new Set(overrides.runs.hideColumns ?? []);
    next.views.runs.columns = reorder(
      next.views.runs.columns.filter((c) => !hidden.has(c)),
      (c) => c,
      overrides.runs.columnOrder,
    );
  }
  return next;
}
