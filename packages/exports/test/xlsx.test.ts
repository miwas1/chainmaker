import type { ExportDefinition, Item } from "@kit/core";
import { describe, expect, it } from "vitest";
import { read, utils } from "xlsx";
import { renderExport } from "../src/index";

const item = (supplier: string, tier: string, micros: number): Item => ({
  id: `${supplier}-${tier}`,
  kind: "quote_cell",
  key: `${supplier}-${tier}`,
  data: {
    line: "Bolt M8",
    tier,
    supplier,
    landed: { amountMicros: micros, currency: "USD" },
    note: "=cmd",
  },
  sources: [],
  fieldSources: {},
  status: "approved",
  flags: [],
});

describe("renderExport xlsx", () => {
  it("writes a comparison sheet and a details sheet", () => {
    const def: ExportDefinition = { id: "x", label: "X", format: "xlsx", pivot: true };
    const out = renderExport(
      def,
      [item("Alpha", "100", 125_000), item("Beta", "100", 118_000), item("Alpha", "500", 110_000)],
      [
        { path: "data.supplier", header: "Supplier" },
        { path: "data.landed", header: "Landed cost" },
        { path: "data.note", header: "Note" },
      ],
      {
        rows: "data.tier",
        columns: "data.supplier",
        value: "data.landed",
        groupBy: "data.line",
        labels: { "data.tier": "Quantity" },
      },
    );
    expect(out.extension).toBe("xlsx");
    const wb = read(out.bytes, { type: "array" });
    expect(wb.SheetNames).toEqual(["Comparison", "Details"]);
    const grid = utils.sheet_to_json<(string | number)[]>(wb.Sheets.Comparison as never, {
      header: 1,
    });
    expect(grid[0]).toEqual(["Bolt M8"]);
    expect(grid[1]).toEqual(["Quantity", "Alpha", "Beta"]);
    expect(grid[2]).toEqual(["100", 0.125, 0.118]);
    const details = utils.sheet_to_json<(string | number)[]>(wb.Sheets.Details as never, {
      header: 1,
    });
    expect(details[1]).toEqual(["Alpha", 0.125, "'=cmd"]);
  });
});
