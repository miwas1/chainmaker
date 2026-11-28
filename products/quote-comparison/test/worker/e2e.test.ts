import { exports } from "cloudflare:workers";
import { bytesFromDataUrl, createTestClient } from "@kit/testing";
import { describe, expect, it } from "vitest";
import { read, utils } from "xlsx";
import expected from "../../fixtures/cases/q01-three-suppliers-clean/expected.json";
import quote1 from "../../fixtures/cases/q01-three-suppliers-clean/inputs/quote/quote-1-apex-fasteners-ltd.pdf?inline";
import quote2 from "../../fixtures/cases/q01-three-suppliers-clean/inputs/quote/quote-2-global-industrial-supply-inc.xlsx?inline";
import quote3 from "../../fixtures/cases/q01-three-suppliers-clean/inputs/quote/quote-3-mainland-hardware-ltd.txt?raw";
import request from "../../fixtures/cases/q01-three-suppliers-clean/inputs/request/request-q01-three-suppliers-clean.pdf?inline";
import rates from "../../fixtures/cases/q01-three-suppliers-clean/reference/rates.csv?raw";
import units from "../../fixtures/cases/q01-three-suppliers-clean/reference/units.csv?raw";

const client = createTestClient((url, init) => exports.default.fetch(url, init), {
  origin: "http://localhost",
});

interface Detail {
  run: { status: string; summary: { suppliers: number; lines: number } };
  items: {
    key: string;
    data: { landedUnitCost: { amountMicros: number } | null; supplier: string };
  }[];
}

describe("quote comparison, upload to workbook", () => {
  it("compares three supplier quotes and exports the comparison workbook", async () => {
    expect(
      (
        await client.upload("/reference/rates", {
          file: [{ name: "rates.csv", bytes: rates, type: "text/csv" }],
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await client.upload("/reference/units", {
          file: [{ name: "units.csv", bytes: units, type: "text/csv" }],
        })
      ).status,
    ).toBe(201);
    const created = await client.upload("/runs", {
      request: [{ name: "request.pdf", bytes: bytesFromDataUrl(request), type: "application/pdf" }],
      quote: [
        {
          name: "quote-1-apex-fasteners-ltd.pdf",
          bytes: bytesFromDataUrl(quote1),
          type: "application/pdf",
        },
        { name: "quote-2-global-industrial-supply-inc.xlsx", bytes: bytesFromDataUrl(quote2) },
        { name: "quote-3-mainland-hardware-ltd.txt", bytes: quote3, type: "text/plain" },
      ],
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const detail = await client.waitForRun<Detail>(id);
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.summary).toMatchObject({ suppliers: 3, lines: 2 });
    for (const cell of expected.cells) {
      const item = detail.items.find((i) => i.key === cell.key);
      expect(item?.data.landedUnitCost?.amountMicros ?? null, cell.key).toBe(
        cell.landedUnitCostMicros,
      );
    }

    expect((await client.call(`/runs/${id}/approve`, client.json({}))).status).toBe(200);
    const exp = await client.call(
      `/runs/${id}/exports`,
      client.json({ exportId: "comparison-xlsx" }),
    );
    expect(exp.status).toBe(201);
    const file = await client.call(`/exports/${((await exp.json()) as { id: string }).id}`);
    expect(file.headers.get("content-type")).toContain("spreadsheetml");
    const wb = read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    expect(wb.SheetNames).toEqual(["Comparison", "Details"]);
    const grid = utils.sheet_to_json<string[]>(wb.Sheets.Comparison as never, { header: 1 });
    expect(grid[0]).toEqual(["REQ-1001"]);
    expect(grid[1]).toEqual([
      "Quantity",
      "Apex Fasteners Ltd",
      "Global Industrial Supply Inc",
      "Mainland Hardware Ltd",
    ]);
    expect(grid[2]?.[0]).toBe("100 each");
  });
});
