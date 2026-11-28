import { exports } from "cloudflare:workers";
import { createTestClient } from "@kit/testing";
import { describe, expect, it } from "vitest";
import order from "../../fixtures/cases/s01-sample/inputs/order.txt?raw";
import catalog from "../../fixtures/cases/s01-sample/reference/catalog.csv?raw";

const client = createTestClient((url, init) => exports.default.fetch(url, init), {
  origin: "http://localhost",
});

interface Detail {
  run: { status: string; summary: { lines: number; unknownCodes: number } };
  items: { key: string; kind: string; flags: { code: string }[] }[];
}

describe("__SLUG__, upload to export", () => {
  it("serves health and public info", async () => {
    expect((await exports.default.fetch("http://localhost/api/health")).status).toBe(200);
    const pub = (await (await exports.default.fetch("http://localhost/api/public")).json()) as {
      product: { slug: string };
    };
    expect(pub.product.slug).toBe("__SLUG__");
  });

  it("runs the sample case and exports the reviewed lines", async () => {
    expect(
      (
        await client.upload("/reference/catalog", {
          file: [{ name: "catalog.csv", bytes: catalog, type: "text/csv" }],
        })
      ).status,
    ).toBe(201);
    const created = await client.upload("/runs", {
      document: [{ name: "order.txt", bytes: order, type: "text/plain" }],
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const detail = await client.waitForRun<Detail>(id);
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.summary).toMatchObject({ lines: 3, unknownCodes: 1 });
    expect(detail.items.find((i) => i.kind === "unknown_code")?.flags.map((f) => f.code)).toContain(
      "unknown_code",
    );

    expect((await client.call(`/runs/${id}/approve`, client.json({}))).status).toBe(200);
    const exp = await client.call(`/runs/${id}/exports`, client.json({ exportId: "lines-csv" }));
    expect(exp.status).toBe(201);
    const file = await client.call(`/exports/${((await exp.json()) as { id: string }).id}`);
    expect(file.headers.get("content-type")).toContain("text/csv");
    expect(await file.text()).toContain("SKU-999");
  });
});
