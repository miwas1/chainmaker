import { env, exports } from "cloudflare:workers";
import { createOrgData, SYSTEM_AUDIT_ORG } from "@kit/server";
import { buildRawEmail, bytesFromDataUrl, createTestClient, inboundEmail } from "@kit/testing";
import { describe, expect, it } from "vitest";
import o02Body from "../../fixtures/cases/o02-northgate-pdf-clean/inputs/email.txt?raw";
import o02Pdf from "../../fixtures/cases/o02-northgate-pdf-clean/inputs/po-ng-77120.pdf?inline";
import aliases from "../../fixtures/cases/o02-northgate-pdf-clean/reference/aliases.csv?raw";
import catalog from "../../fixtures/cases/o02-northgate-pdf-clean/reference/catalog.csv?raw";
import customers from "../../fixtures/cases/o02-northgate-pdf-clean/reference/customers.csv?raw";
import o23Expected from "../../fixtures/cases/o23-new-part-number-wrong-sku/expected.json";
import o23Body from "../../fixtures/cases/o23-new-part-number-wrong-sku/inputs/email.txt?raw";
import worker from "./entry";

const client = createTestClient((url, init) => exports.default.fetch(url, init), {
  origin: "http://localhost",
});

interface Line {
  id: string;
  key: string;
  status: string;
  data: {
    partNumber: string | null;
    sku: string | null;
    quantity: number | null;
    unit: string | null;
    matchedBy: string | null;
  };
  flags: { code: string; severity: string; resolved?: unknown }[];
}
interface Detail {
  run: {
    id: string;
    status: string;
    channel: string;
    intake: { from: string; subject: string } | null;
    summary: { account: string | null; lines: number };
  };
  items: Line[];
  documents: { filename: string }[];
}

/** Imports the three reference sets and sets the intake allowlist; returns the intake address. */
async function setup(allowlist: string[]): Promise<string> {
  for (const [set, csv] of [
    ["catalog", catalog],
    ["customers", customers],
    ["aliases", aliases],
  ] as const) {
    const res = await client.upload(`/reference/${set}`, {
      file: [{ name: `${set}.csv`, bytes: csv, type: "text/csv" }],
    });
    expect(res.status, set).toBe(201);
  }
  const res = await client.call("/intake", client.json({ allowlist }, "PUT"));
  expect(res.status).toBe(200);
  const intake = (await res.json()) as { localPart: string };
  return `${intake.localPart}@in.orders.example.com`;
}

/** The fixture body without its header lines (the email handler writes them from the message). */
const bodyOf = (fixture: string) => fixture.slice(fixture.indexOf("\n\n") + 2);

function o02Message() {
  return buildRawEmail({
    from: '"Priya Shah" <purchasing@northgate-fm.example>',
    to: "orders@in.orders.example.com",
    subject: "Order NG-77120",
    text: bodyOf(o02Body),
    attachments: [
      {
        filename: "po-ng-77120.pdf",
        contentType: "application/pdf",
        bytes: bytesFromDataUrl(o02Pdf),
      },
    ],
  });
}

async function runs(): Promise<{ id: string; channel: string }[]> {
  return (
    (await (await client.call("/runs")).json()) as { runs: { id: string; channel: string }[] }
  ).runs;
}

async function auditActions(): Promise<{ action: string; detail: { reason?: string } | null }[]> {
  const body = (await (await client.call("/audit")).json()) as {
    entries: { action: string; detail: { reason?: string } | null }[];
  };
  return body.entries;
}

describe("email intake", () => {
  it("turns an allowed sender's email into a run with the body and attachment as documents", async () => {
    const address = await setup(["purchasing@northgate-fm.example"]);
    const message = inboundEmail(o02Message(), {
      from: "purchasing@northgate-fm.example",
      to: address,
    });
    await worker.email(message, env);
    expect(message.rejected).toBeNull();

    const [run] = await runs();
    expect(run?.channel).toBe("email");
    const detail = await client.waitForRun<Detail>(run?.id ?? "");
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.intake).toMatchObject({
      from: "purchasing@northgate-fm.example",
      subject: "Order NG-77120",
    });
    expect(detail.documents.map((d) => d.filename).sort()).toEqual([
      "email.txt",
      "po-ng-77120.pdf",
    ]);
    expect(detail.run.summary).toMatchObject({ account: "C1002", lines: 3 });
    const bySku = Object.fromEntries(detail.items.map((i) => [i.data.sku, i.data]));
    expect(bySku["GU10-5W-WW"]).toMatchObject({ quantity: 50, unit: "pack", matchedBy: "alias" });
    expect(bySku["PNL-LED-36"]).toMatchObject({ quantity: 8, unit: "carton" });
    expect(bySku["SKT-2G-WH"]).toMatchObject({ quantity: 30, unit: "each" });
    expect((await auditActions()).some((e) => e.action === "run.created")).toBe(true);
  });

  it("rejects and audits mail from a sender not on the allowlist", async () => {
    const address = await setup(["@brightline-elec.example"]);
    const before = (await runs()).length;
    const message = inboundEmail(o02Message(), {
      from: "purchasing@northgate-fm.example",
      to: address,
    });
    await worker.email(message, env);
    expect(message.rejected).toMatch(/not allowed/);
    expect((await runs()).length).toBe(before);
    const rejected = (await auditActions()).find((e) => e.action === "email.rejected");
    expect(rejected?.detail?.reason).toBe("sender_not_allowed");
  });

  it("rejects and audits mail to an unknown address", async () => {
    await setup(["purchasing@northgate-fm.example"]);
    const before = (await runs()).length;
    const message = inboundEmail(o02Message(), {
      from: "purchasing@northgate-fm.example",
      to: "orders-unknown@in.orders.example.com",
    });
    await worker.email(message, env);
    expect(message.rejected).toBe("Unknown recipient.");
    expect((await runs()).length).toBe(before);
    const system = await createOrgData(env, SYSTEM_AUDIT_ORG).audit.list();
    expect(
      system.some(
        (e) =>
          e.action === "email.rejected" &&
          (e.detail as { reason?: string }).reason === "unknown_address",
      ),
    ).toBe(true);
  });

  it("requires DMARC to pass unless turned off, and trusts only Cloudflare's own result header", async () => {
    const address = await setup(["purchasing@northgate-fm.example"]);
    const strict = { ...env, EMAIL_REQUIRE_DMARC: undefined };
    const spoofed = inboundEmail(o02Message(), {
      from: "purchasing@northgate-fm.example",
      to: address,
    });
    await worker.email(spoofed, strict);
    expect(spoofed.rejected).toMatch(/could not be verified/);

    // A sender-supplied header after Cloudflare's does not count.
    const forged = buildRawEmail({
      from: "purchasing@northgate-fm.example",
      to: "orders@in.orders.example.com",
      subject: "Order",
      text: "1 x MCB-16C each",
      headers: { "Authentication-Results": "mx.cloudflare.net; dmarc=fail", "X-Note": "x" },
    }).replace("X-Note: x", "Authentication-Results: mx.cloudflare.net; dmarc=pass");
    const forgedMessage = inboundEmail(forged, {
      from: "purchasing@northgate-fm.example",
      to: address,
    });
    await worker.email(forgedMessage, strict);
    expect(forgedMessage.rejected).toMatch(/could not be verified/);

    const verified = inboundEmail(
      buildRawEmail({
        from: '"Priya Shah" <purchasing@northgate-fm.example>',
        to: "orders@in.orders.example.com",
        subject: "Order NG-77120",
        text: bodyOf(o02Body),
        headers: { "Authentication-Results": "mx.cloudflare.net; dkim=pass; spf=pass; dmarc=pass" },
        attachments: [
          {
            filename: "po-ng-77120.pdf",
            contentType: "application/pdf",
            bytes: bytesFromDataUrl(o02Pdf),
          },
        ],
      }),
      { from: "purchasing@northgate-fm.example", to: address },
    );
    await worker.email(verified, strict);
    expect(verified.rejected).toBeNull();
  });
});

describe("learning from corrections", () => {
  it("a corrected SKU match teaches the customer's part number for the next order", async () => {
    await setup([]);
    const upload = async () => {
      const res = await client.upload("/runs", {
        order: [{ name: "email.txt", bytes: o23Body, type: "text/plain" }],
      });
      expect(res.status).toBe(201);
      return client.waitForRun<Detail>(((await res.json()) as { id: string }).id);
    };

    // First order: the new part number K-7020 is matched by description to the wrong SKU.
    const first = await upload();
    const line = first.items.find((i) => i.data.partNumber === "K-7020");
    expect(line?.data).toMatchObject({ sku: "CND-25", matchedBy: "description" });
    expect(line?.flags.map((f) => f.code)).toContain("match_by_description");

    // The reviewer corrects the SKU; quantity and unit are worked out again for the new SKU.
    const patch = await client.call(
      `/runs/${first.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "CND-20" } }, "PATCH"),
    );
    expect(patch.status).toBe(200);
    const edited = ((await patch.json()) as { item: Line }).item;
    expect(edited.data).toMatchObject({
      sku: "CND-20",
      quantity: 40,
      unit: "each",
      matchedBy: "reviewer",
    });
    const approve = await client.call(`/runs/${first.run.id}/approve`, client.json({}));
    expect(approve.status).toBe(200);
    expect(
      ((await approve.json()) as { learned: { set: string; added: number }[] }).learned,
    ).toEqual([expect.objectContaining({ set: "aliases", added: 1 })]);
    const learned = (await (await client.call("/reference/aliases?q=K-7020")).json()) as {
      rows: { data: { partNumber: string; sku: string } }[];
    };
    expect(
      learned.rows.some((r) => r.data.partNumber === "K-7020" && r.data.sku === "CND-20"),
    ).toBe(true);

    // Next order with the same part number: matched through the alias, no flag.
    const second = await upload();
    const again = second.items.find((i) => i.data.partNumber === "K-7020");
    expect(again?.data).toMatchObject({
      sku: "CND-20",
      quantity: 40,
      unit: "each",
      matchedBy: "alias",
    });
    expect(again?.flags.filter((f) => f.severity !== "info")).toEqual([]);
  });

  it("a SKU that is not in the catalog blocks approval", async () => {
    await setup([]);
    const res = await client.upload("/runs", {
      order: [{ name: "email.txt", bytes: o23Body, type: "text/plain" }],
    });
    const run = await client.waitForRun<Detail>(((await res.json()) as { id: string }).id);
    const line = run.items.find((i) => i.data.partNumber === "K-7020");
    const patch = await client.call(
      `/runs/${run.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "NOPE-1" } }, "PATCH"),
    );
    const item = ((await patch.json()) as { item: Line }).item;
    expect(item.flags.find((f) => f.code === "sku_not_in_catalog")?.severity).toBe("block");
    expect((await client.call(`/runs/${run.run.id}/approve`, client.json({}))).status).toBe(409);
  });
});

describe("draft order export", () => {
  it("follows the org's column layout for its order system's import", async () => {
    await setup([]);
    const res = await client.upload("/runs", {
      order: [{ name: "email.txt", bytes: o23Body, type: "text/plain" }],
    });
    const run = await client.waitForRun<Detail>(((await res.json()) as { id: string }).id);
    const line = run.items.find((i) => i.data.partNumber === "K-7020");
    await client.call(
      `/runs/${run.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "CND-20" } }, "PATCH"),
    );
    expect((await client.call(`/runs/${run.run.id}/approve`, client.json({}))).status).toBe(200);

    const overrides = {
      fields: {
        sku: { label: "ItemCode" },
        quantity: { label: "OrderQty" },
        unit: { label: "UOM" },
      },
      review: {
        hideColumns: [
          "line",
          "partNumber",
          "description",
          "catalogDescription",
          "orderedQuantity",
          "orderedUnit",
        ],
        columnOrder: ["sku", "quantity", "unit", "requestedDate"],
      },
    };
    expect((await client.call("/ui-overrides", client.json(overrides, "PUT"))).status).toBe(200);
    const exp = await client.call(
      `/runs/${run.run.id}/exports`,
      client.json({ exportId: "order-csv" }),
    );
    expect(exp.status).toBe(201);
    const file = await client.call(`/exports/${((await exp.json()) as { id: string }).id}`);
    const lines = (await file.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(lines[0]).toBe("ItemCode,OrderQty,UOM,Required by");
    expect(lines).toContain("CND-20,40,each,2027-01-08");
  });
});

interface EvalBody {
  result: { status: string; passed: boolean | null };
  report: { cases: { id: string; counts: Record<string, number> }[] } | null;
}

describe("in-app replay sets", () => {
  it("replays an uploaded historical case and serves the report", async () => {
    await setup([]);
    const created = await client.call("/eval-sets", client.json({ name: "Customer history" }));
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const badForm = new FormData();
    badForm.append("order", new File([o23Body], "email.txt", { type: "text/plain" }));
    badForm.append("expected", new File(['{"not":"the format"}'], "expected.json"));
    expect(
      (await client.call(`/eval-sets/${id}/cases`, { method: "POST", body: badForm })).status,
    ).toBe(422);

    const form = new FormData();
    form.append("name", "KS-2263");
    form.append("order", new File([o23Body], "email.txt", { type: "text/plain" }));
    form.append(
      "expected",
      new File([JSON.stringify(o23Expected)], "expected.json", { type: "application/json" }),
    );
    expect(
      (await client.call(`/eval-sets/${id}/cases`, { method: "POST", body: form })).status,
    ).toBe(201);

    const run = await client.call(`/eval-sets/${id}/run`, client.json({}));
    expect(run.status).toBe(201);
    const resultId = ((await run.json()) as { id: string }).id;
    let body: EvalBody | null = null;
    for (let i = 0; i < 60; i++) {
      body = (await (await client.call(`/eval-results/${resultId}`)).json()) as EvalBody;
      if (body?.result.status === "done" || body?.result.status === "failed") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(body?.result).toMatchObject({ status: "done", passed: true });
    expect(body?.report?.cases[0]).toMatchObject({
      id: "KS-2263",
      counts: { wrong_unflagged: 0, missed_unflagged: 0 },
    });
    const html = await client.call(`/eval-results/${resultId}/report`);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(await html.text()).toContain("KS-2263");
  });
});
