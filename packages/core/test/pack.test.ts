import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  definePack,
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
