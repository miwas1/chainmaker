import type { ExportDefinition, Item } from "@kit/core";
import { describe, expect, it } from "vitest";
import { renderExport, safeCell } from "../src/index";

const def: ExportDefinition = {
  id: "x",
  label: "X",
  format: "csv",
  columns: [
    { path: "kind", header: "Finding" },
    { path: "data.reference", header: "Reference" },
    { path: "data.amount", header: "Amount", format: "money" },
    { path: "flags", header: "Flags", format: "flags" },
  ],
};

const item = (status: Item["status"], reference: string): Item => ({
  id: "i",
  kind: "amount_mismatch",
  key: "k",
  data: { reference, amount: { amountMinor: -128450, currency: "NGN" } },
  sources: [],
  fieldSources: {},
  status,
  flags: [
    { code: "source_unverified", severity: "review", message: "m" },
    { code: "x", severity: "info", message: "m", resolved: { by: "u", at: "t" } },
  ],
});

describe("renderExport csv", () => {
  it("writes approved and edited items with formatted money and unresolved flags", () => {
    const out = renderExport(def, [
      item("approved", "INV, 1"),
      item("proposed", "skip"),
      item("edited", "=HYPERLINK()"),
    ]);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(out.bytes);
    expect(text.startsWith("﻿Finding,Reference,Amount,Flags\r\n")).toBe(true);
    expect(text).toContain('amount_mismatch,"INV, 1",-1284.50,source_unverified\r\n');
    expect(text).toContain("'=HYPERLINK()");
    expect(text).not.toContain("skip");
  });

  it("neutralises formula injection but keeps negative numbers", () => {
    expect(safeCell("-12.50")).toBe("-12.50");
    expect(safeCell("-cmd")).toBe("'-cmd");
    expect(safeCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
});
