import { describe, expect, it } from "vitest";
import {
  addPrecise,
  dividePrecise,
  formatPrecise,
  multiplyPrecise,
  parseLeadTime,
  parseQuantityList,
  parseUnit,
  toMoney,
  toPrecise,
} from "../src/index";

describe("precise money", () => {
  it("normalises a pack price to a per-unit price without floats", () => {
    const box = toPrecise({ amountMinor: 1250, currency: "USD" });
    const each = dividePrecise(box, 100);
    expect(each).toEqual({ amountMicros: 125_000, currency: "USD" });
    expect(formatPrecise(each)).toBe("0.1250");
    expect(toMoney(each)).toEqual({ amountMinor: 12, currency: "USD" });
  });

  it("converts currency by an exact decimal rate", () => {
    const usd = toPrecise({ amountMinor: 1250, currency: "USD" });
    expect(multiplyPrecise(usd, "1650.25", "NGN")).toEqual({
      amountMicros: 20_628_125_000,
      currency: "NGN",
    });
    expect(() => addPrecise(usd, toPrecise({ amountMinor: 1, currency: "NGN" }))).toThrow(
      /mismatch/,
    );
  });

  it("rounds half to even", () => {
    expect(dividePrecise({ amountMicros: 5, currency: "USD" }, 2).amountMicros).toBe(2);
    expect(dividePrecise({ amountMicros: 7, currency: "USD" }, 2).amountMicros).toBe(4);
  });
});

describe("units", () => {
  it.each([
    ["each", 1],
    ["EA", 1],
    ["box of 100", 100],
    ["Pack of 50", 50],
    ["100/box", 100],
    ["per 100", 100],
    ["carton x 24", 24],
  ])("%s", (text, factor) => {
    expect(parseUnit(text)).toEqual({ ok: true, unit: { base: "each", factor } });
  });

  it("reports a pack without a size and unknown units instead of guessing", () => {
    expect(parseUnit("box")).toEqual({ ok: false, reason: "pack_size_missing" });
    expect(parseUnit("drum")).toEqual({ ok: false, reason: "unknown" });
    expect(parseUnit("kg", { kg: { base: "g", factor: 1000 } })).toEqual({
      ok: true,
      unit: { base: "g", factor: 1000 },
    });
  });

  it("parses quantity tiers and lead times", () => {
    expect(parseQuantityList("100 / 500 / 1,000")).toEqual([100, 500, 1000]);
    expect(parseQuantityList("250, 1000 and 5000")).toEqual([250, 1000, 5000]);
    expect(parseLeadTime("10 working days")).toEqual({ ok: true, days: 14, range: false });
    expect(parseLeadTime("2-3 weeks")).toEqual({ ok: true, days: 21, range: true });
    expect(parseLeadTime("Ex stock")).toEqual({ ok: true, days: 0, range: false });
    expect(parseLeadTime("TBC")).toEqual({ ok: false, reason: "vague" });
  });
});
