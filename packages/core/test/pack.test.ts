import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  definePack,
  defineUi,
  describeFields,
  exportColumns,
  getPath,
  schemaHasPath,
  setPath,
  sourced,
  sourcedRecord,
  sourcedRegistry,
} from "../src/index";

const Item = z.object({
  reference: z.string(),
  amount: z.object({ amountMinor: z.number(), currency: z.string() }),
});

const ui = (columns = [{ path: "reference" }, { path: "amount", format: "money" as const }]) =>
  defineUi({
    branding: { name: "Demo", accent: "#0f766e" },
    nav: [{ view: "runs" }],
    views: {
      intake: { title: "New", inputs: ["doc"] },
      runs: { columns: ["createdAt", "status"] },
      review: { panels: [{ type: "table", source: "items", columns }] },
    },
  });

function pack(overrides: Record<string, unknown> = {}) {
  return {
    id: "demo",
    name: "Demo",
    version: "0.1.0",
    inputs: {
      doc: {
        label: "Doc",
        accept: ["pdf" as const],
        extract: { schema: z.object({}), prompt: "p", tier: "balanced" as const },
      },
    },
    reference: {},
    checks: [{ id: "a", run: () => ({}) }],
    result: {
      kinds: ["k"],
      itemSchema: Item,
      summarySchema: z.object({}),
      summarize: () => ({ summary: {} }),
    },
    exports: [
      {
        id: "csv",
        label: "CSV",
        format: "csv" as const,
        columns: [{ path: "data.reference", header: "Ref" }],
      },
    ],
    ui: ui(),
    ...overrides,
  };
}

describe("definePack", () => {
  it("accepts a valid pack", () => {
    expect(definePack(pack()).id).toBe("demo");
  });

  it("fails loudly on unknown export paths and duplicate checks", () => {
    expect(() =>
      definePack(
        pack({
          checks: [
            { id: "a", run: () => ({}) },
            { id: "a", run: () => ({}) },
          ],
          exports: [
            {
              id: "csv",
              label: "CSV",
              format: "csv",
              columns: [{ path: "data.nope", header: "x" }],
            },
          ],
        }),
      ),
    ).toThrow(/duplicate check id "a"[\s\S]*data\.nope/);
  });
});

describe("UI manifest", () => {
  it("fails the build with a clear message for an unknown schema path", () => {
    expect(() =>
      definePack(pack({ ui: ui([{ path: "reference" }, { path: "dueDate" }]) })),
    ).toThrow('ui.views.review.panels[0].columns[1]: "dueDate" is not a path in the item schema');
  });

  it("derives export columns from the review table when an export declares none", () => {
    const p = definePack(pack({ exports: [{ id: "x", label: "X", format: "csv" }] }));
    expect(exportColumns(p, p.exports[0] as never).map((c: { path: string }) => c.path)).toEqual([
      "kind",
      "data.reference",
      "data.amount",
      "status",
      "flags",
    ]);
  });

  it("describes fields for widgets, recognising money and enums", () => {
    const fields = describeFields(
      z.object({
        amount: z.object({ amountMinor: z.number(), currency: z.string() }).nullable(),
        kind: z.enum(["a", "b"]),
        note: z.string(),
      }),
      { note: { format: "longtext", label: "Notes" } },
    );
    expect(fields.amount).toMatchObject({ format: "money", nullable: true, label: "Amount" });
    expect(fields.kind).toMatchObject({ format: "enum", enumValues: ["a", "b"] });
    expect(fields.note).toMatchObject({ format: "longtext", label: "Notes" });
  });
});

describe("sourced schemas", () => {
  it("registers scalars and records with their verification rules", () => {
    const amount = sourced(z.string(), { critical: true });
    const kind = sourced(z.enum(["a", "b"]));
    const line = sourcedRecord({ ref: z.string(), type: z.enum(["x"]) });
    expect(sourcedRegistry.get(amount as never)).toEqual({
      kind: "scalar",
      critical: true,
      verifyValues: ["value"],
    });
    expect(sourcedRegistry.get(kind as never)?.verifyValues).toEqual([]);
    expect(sourcedRegistry.get(line as never)?.verifyValues).toEqual(["ref"]);
    expect(amount.parse({ value: null, quote: null, page: null, row: null })).toBeTruthy();
  });

  it("resolves paths through objects and arrays", () => {
    const schema = z.object({ lines: z.array(z.object({ amount: z.string() })).optional() });
    expect(schemaHasPath(schema, "lines.amount")).toBe(true);
    expect(schemaHasPath(schema, "lines.nope")).toBe(false);
    expect(getPath({ a: { b: 2 } }, "a.b")).toBe(2);
    expect(setPath({ a: { b: 2 } }, "a.c", 3)).toEqual({ a: { b: 2, c: 3 } });
  });
});
