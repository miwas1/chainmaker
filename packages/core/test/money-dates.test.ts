import { describe, expect, it } from "vitest";
import {
  formatMoney,
  money,
  moneyToDecimal,
  normalizeKey,
  normalizeName,
  parseAmount,
  parseDate,
  subMoney,
} from "../src/index";

describe("parseAmount", () => {
  const ok = (printed: string, currency = "USD", decimal?: "." | ",") =>
    parseAmount(printed, currency, { decimal });

  it.each([
    ["1,284.50", 128450, false],
    ["(250.00)", 25000, true],
    ["250.00 CR", 25000, true],
    ["250.00 DR", 25000, false],
    ["-1,000.00", 100000, true],
    ["1,000.00-", 100000, true],
    ["₦12,000", 1200000, false],
    ["USD 7.5", 750, false],
    ["1,234", 123400, false],
    ["0.00", 0, false],
  ])("%s", (printed, minor, negative) => {
    expect(ok(printed)).toEqual({ ok: true, minor, negative });
  });

  it("uses the declared decimal comma", () => {
    expect(ok("1.284,50", "EUR", ",")).toEqual({ ok: true, minor: 128450, negative: false });
    expect(ok("1 284,50", "EUR", ",")).toEqual({ ok: true, minor: 128450, negative: false });
  });

  it("reports ambiguity instead of guessing", () => {
    expect(ok("1.234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(ok("12.345", "USD")).toEqual({ ok: false, reason: "ambiguous" });
    expect(ok("abc")).toEqual({ ok: false, reason: "invalid" });
    expect(ok("")).toEqual({ ok: false, reason: "empty" });
  });

  it("respects currency minor digits", () => {
    expect(ok("1,000", "JPY")).toEqual({ ok: true, minor: 1000, negative: false });
    expect(ok("1.250", "KWD", ".")).toEqual({ ok: true, minor: 1250, negative: false });
  });
});

describe("money", () => {
  it("formats and subtracts in integer minor units", () => {
    expect(moneyToDecimal(money(-5, "USD"))).toBe("-0.05");
    expect(formatMoney(money(123456789, "NGN"))).toBe("1,234,567.89");
    expect(subMoney(money(100, "USD"), money(250, "USD")).amountMinor).toBe(-150);
    expect(() => subMoney(money(1, "USD"), money(1, "EUR"))).toThrow(/Currency mismatch/);
    expect(() => money(1.5, "USD")).toThrow(/integers/);
  });
});

describe("parseDate", () => {
  it.each([
    ["2026-10-14", "2026-10-14"],
    ["14/10/2026", "2026-10-14"],
    ["10/14/2026", "2026-10-14"],
    ["14 Oct 2026", "2026-10-14"],
    ["Oct 14, 2026", "2026-10-14"],
    ["14-Oct-26", "2026-10-14"],
    ["05/05/2026", "2026-05-05"],
  ])("%s", (printed, date) => {
    expect(parseDate(printed)).toEqual({ ok: true, date });
  });

  it("flags day/month ambiguity unless the order is known", () => {
    expect(parseDate("03/04/2026")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parseDate("03/04/2026", { order: "dmy" })).toEqual({ ok: true, date: "2026-04-03" });
    expect(parseDate("31/02/2026")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("normalize", () => {
  it("normalises keys and company names", () => {
    expect(normalizeKey(" inv-00123 ")).toBe("INV00123");
    expect(normalizeName("Northwind Fasteners Ltd.")).toBe("northwind fasteners");
    expect(normalizeName("NORTHWIND FASTENERS LIMITED")).toBe("northwind fasteners");
  });
});
