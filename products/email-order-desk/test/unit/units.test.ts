import { describe, expect, it } from "vitest";
import type { CatalogRow } from "../../schemas";
import { convertLine, parseOrderedUnit } from "../../units";

const box100: CatalogRow = { sku: "CT", description: "Cable tie", unit: "box", packSize: 100 };
const each: CatalogRow = { sku: "MCB", description: "MCB", unit: "each", packSize: 1 };
const roll100: CatalogRow = {
  sku: "TE",
  description: "Twin and earth",
  unit: "roll",
  packSize: 100,
};
const metre: CatalogRow = { sku: "SY", description: "SY cable", unit: "m", packSize: 1 };
const codes = (c: { flags: { code: string; severity: string }[] }) =>
  c.flags.map((f) => `${f.code}:${f.severity}`);

describe("parseOrderedUnit", () => {
  it("reads trade abbreviations and printed pack sizes", () => {
    expect(parseOrderedUnit("boxes of 100")).toEqual({ name: "box", printedSize: 100 });
    expect(parseOrderedUnit("100/box")).toEqual({ name: "box", printedSize: 100 });
    expect(parseOrderedUnit("ctn")).toEqual({ name: "carton", printedSize: null });
    expect(parseOrderedUnit("No.")).toEqual({ name: "each", printedSize: null });
    expect(parseOrderedUnit("lm")).toEqual({ name: "m", printedSize: null });
    expect(parseOrderedUnit("roll 100m")).toEqual({ name: "roll", printedSize: 100 });
    expect(parseOrderedUnit("lot")).toBeNull();
  });
});

describe("convertLine", () => {
  it("keeps the same unit and converts whole packs", () => {
    expect(convertLine("10", "boxes", box100)).toMatchObject({
      quantity: 10,
      unit: "box",
      flags: [],
    });
    expect(convertLine("500", "pcs", box100)).toMatchObject({ quantity: 5, unit: "box" });
    expect(convertLine("5", "dozen", { ...box100, unit: "pack", packSize: 10 })).toMatchObject({
      quantity: 6,
      unit: "pack",
    });
    expect(convertLine("2", "boxes of 50", each)).toMatchObject({ quantity: 100, unit: "each" });
    expect(convertLine("12.5", "m", metre)).toMatchObject({ quantity: 12.5, unit: "m" });
    expect(convertLine("300", "m", roll100)).toMatchObject({ quantity: 3, unit: "roll" });
  });

  it("blocks instead of guessing", () => {
    expect(codes(convertLine("10", null, box100))).toEqual(["unit_missing:block"]);
    expect(codes(convertLine("10", "lot", box100))).toEqual(["unit_ambiguous:block"]);
    expect(codes(convertLine("5", "boxes of 50", box100))).toEqual(["pack_size_conflict:block"]);
    expect(codes(convertLine("530", "pcs", box100))).toEqual(["pack_size_conflict:block"]);
    expect(codes(convertLine("2", "cartons", each))).toEqual(["unit_ambiguous:block"]);
    expect(codes(convertLine("2-3", "boxes", box100))).toEqual(["quantity_unclear:block"]);
    expect(codes(convertLine("about 10", "ea", each))).toEqual(["quantity_unclear:block"]);
    expect(codes(convertLine("2.5", "ea", each))).toEqual(["quantity_unclear:block"]);
    expect(codes(convertLine("250", "m", roll100))).toEqual(["pack_size_conflict:block"]);
    expect(convertLine("10", null, box100).quantity).toBeNull();
  });
});
