/**
 * Kit flows in the Workers runtime with the localhost development identity: the walking
 * skeleton (upload to export), email intake, learning, export layouts and replay sets.
 * Kept in one file: the Workers Vitest pool crashed on a fourth runtime test file in this
 * package ("Message is too large", 2026-11-29; docs/decisions.md).
 */

import { env, exports } from "cloudflare:workers";
import { createOrgData, SYSTEM_AUDIT_ORG } from "@kit/server";
import { buildRawEmail, bytesFromDataUrl, createTestClient, inboundEmail } from "@kit/testing";
import { describe, expect, it } from "vitest";
import order01 from "../../fixtures/cases/k01-clean-pdf/inputs/order-ord-1.pdf?inline";
import aliasesCsv from "../../fixtures/cases/k01-clean-pdf/reference/aliases.csv?raw";
import catalogCsv from "../../fixtures/cases/k01-clean-pdf/reference/catalog.csv?raw";
import k03Expected from "../../fixtures/cases/k03-new-part-number/expected.json";
import k03Order from "../../fixtures/cases/k03-new-part-number/inputs/order.txt?raw";
import order05 from "../../fixtures/cases/k05-misread-quantity/inputs/order-ord-5.pdf?inline";
import k06Body from "../../fixtures/cases/k06-email-with-attachment/inputs/email.txt?raw";
import k06Pdf from "../../fixtures/cases/k06-email-with-attachment/inputs/po-ord-6.pdf?inline";
import worker from "./entry";

const client = createTestClient((url, init) => exports.default.fetch(url, init), {
  origin: "http://localhost",
});
const SENDER = "buyer@customer.example";

interface Line {
  id: string;
  status: string;
  data: {
    code: string | null;
    sku: string | null;
    quantity: number | null;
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
    summary: { lines: number };
  };
  items: Line[];
  documents: { filename: string }[];
}

/** Imports the reference sets and sets the intake allowlist; returns the intake address. */
async function setup(allowlist: string[]): Promise<string> {
  for (const [set, csv] of [
    ["aliases", aliasesCsv],
    ["catalog", catalogCsv],
  ] as const)
    expect(
      (
        await client.upload(`/reference/${set}`, {
          file: [{ name: `${set}.csv`, bytes: csv, type: "text/csv" }],
        })
      ).status,
      set,
    ).toBe(201);
  const res = await client.call("/intake", client.json({ allowlist }, "PUT"));
  expect(res.status).toBe(200);
  return `${((await res.json()) as { localPart: string }).localPart}@in.kit.example`;
}

/** The fixture body without its header lines (the email handler writes them from the message). */
const bodyOf = (fixture: string) => fixture.slice(fixture.indexOf("\n\n") + 2);
const k06Message = (headers: Record<string, string> = {}) =>
  buildRawEmail({
    from: `"Pat Buyer" <${SENDER}>`,
    to: "orders@in.kit.example",
    subject: "Order ORD-6",
    text: bodyOf(k06Body),
    headers,
    attachments: [
      { filename: "po-ord-6.pdf", contentType: "application/pdf", bytes: bytesFromDataUrl(k06Pdf) },
    ],
  });
const runs = async () =>
  ((await (await client.call("/runs")).json()) as { runs: { id: string; channel: string }[] }).runs;
const audit = async () =>
  (
    (await (await client.call("/audit")).json()) as {
      entries: { action: string; detail: { reason?: string } | null }[];
    }
  ).entries;

interface RunDetail {
  run: {
    id: string;
    status: string;
    summary: Record<string, unknown>;
    runFlags: { code: string; severity: string }[];
    firstOpenedAt: string | null;
  };
  items: {
    id: string;
    key: string;
    status: string;
    data: Record<string, unknown>;
    flags: { code: string; severity: string; path?: string }[];
    fieldSources: Record<string, { status: string; source: { kind: string } }>;
  }[];
  canApprove: boolean;
}

async function importReference() {
  expect(
    (
      await client.upload("/reference/aliases", {
        file: [{ name: "aliases.csv", bytes: aliasesCsv, type: "text/csv" }],
      })
    ).status,
  ).toBe(201);
  const res = await client.upload("/reference/catalog", {
    file: [{ name: "catalog.csv", bytes: catalogCsv, type: "text/csv" }],
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { version: number; rowCount: number };
}

async function startRun(pdf: string, name: string) {
  const res = await client.upload("/runs", {
    document: [{ name, bytes: bytesFromDataUrl(pdf), type: "application/pdf" }],
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

describe("walking skeleton: upload to export", () => {
  it("refuses a run before the reference data is imported", async () => {
    const res = await client.upload("/runs", {
      document: [
        { name: "order-ord-1.pdf", bytes: bytesFromDataUrl(order01), type: "application/pdf" },
      ],
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("reference_missing");
  });

  it("imports reference data, reads a PDF, takes edits and approval, and exports CSV", async () => {
    expect((await importReference()).rowCount).toBe(4);
    const id = await startRun(order01, "order-ord-1.pdf");
    const detail = await client.waitForRun<RunDetail>(id);
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.firstOpenedAt).not.toBeNull();
    expect(detail.run.summary).toMatchObject({ title: "ORD-1", lines: 2, unknownCodes: 0 });
    expect(detail.items.map((i) => i.key).sort()).toEqual(["line:SKU100:1", "line:SKU200:1"]);
    for (const item of detail.items)
      expect(item.fieldSources.quantity).toMatchObject({
        status: "verified",
        source: { kind: "pdf" },
      });
    expect(detail.run.runFlags.filter((f) => f.severity === "block")).toEqual([]);

    // An edit is stored as a correction and the item becomes "edited".
    const target = detail.items[0];
    if (!target) throw new Error("no items");
    const edit = await client.call(
      `/runs/${id}/items/${target.id}`,
      client.json({ set: { note: "Customer confirmed by phone" } }, "PATCH"),
    );
    expect(edit.status).toBe(200);
    expect(((await edit.json()) as { item: { status: string } }).item.status).toBe("edited");
    // Invalid edits are rejected by the item schema.
    expect(
      (
        await client.call(
          `/runs/${id}/items/${target.id}`,
          client.json({ set: { quantity: "lots" } }, "PATCH"),
        )
      ).status,
    ).toBe(422);

    expect((await client.call(`/runs/${id}/approve`, client.json({}))).status).toBe(200);
    const created = await client.call(
      `/runs/${id}/exports`,
      client.json({ exportId: "review-csv" }),
    );
    expect(created.status).toBe(201);
    const download = await client.call(`/exports/${((await created.json()) as { id: string }).id}`);
    expect(download.headers.get("content-disposition")).toMatch(/attachment/);
    const csv = await download.text();
    expect(csv.split("\r\n")[0]).toContain("Finding,SKU");
    expect(csv).toContain("SKU-200");
    expect(csv).toContain("Customer confirmed by phone");
    expect(((await (await client.call(`/runs/${id}`)).json()) as RunDetail).run.status).toBe(
      "exported",
    );
  });

  it("flags a value the document does not contain and blocks approval until resolved", async () => {
    await importReference();
    const id = await startRun(order05, "order-ord-5.pdf");
    const detail = await client.waitForRun<RunDetail>(id);
    const unverified = detail.items
      .flatMap((i) => i.flags)
      .filter((f) => f.code === "source_unverified");
    expect(unverified.length).toBeGreaterThan(0);
    expect(unverified.every((f) => f.severity === "block")).toBe(true);
    expect(detail.canApprove).toBe(false);
    expect((await client.call(`/runs/${id}/approve`, client.json({}))).status).toBe(409);
  });

  it("never signs in the development identity off localhost", async () => {
    expect((await exports.default.fetch("https://kit.example.com/api/runs")).status).toBe(401);
  });

  it("serves documents only through the API and 404s unknown ids", async () => {
    expect((await client.call("/documents/does-not-exist/content")).status).toBe(404);
  });
});

describe("email intake", () => {
  it("turns an allowed sender's email into a run with the body and attachment as documents", async () => {
    const address = await setup([SENDER]);
    const message = inboundEmail(k06Message(), { from: SENDER, to: address });
    await worker.email(message, env);
    expect(message.rejected).toBeNull();
    const [run] = await runs();
    expect(run?.channel).toBe("email");
    const detail = await client.waitForRun<Detail>(run?.id ?? "");
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.intake).toMatchObject({ from: SENDER, subject: "Order ORD-6" });
    expect(detail.documents.map((d) => d.filename).sort()).toEqual(["email.txt", "po-ord-6.pdf"]);
    expect(detail.items.map((i) => i.data.sku).sort()).toEqual(["SKU-300", "SKU-400"]);
    expect((await audit()).some((e) => e.action === "run.created")).toBe(true);
  });

  it("rejects and audits mail from a sender not on the allowlist", async () => {
    const address = await setup(["@someone-else.example"]);
    const before = (await runs()).length;
    const message = inboundEmail(k06Message(), { from: SENDER, to: address });
    await worker.email(message, env);
    expect(message.rejected).toMatch(/not allowed/);
    expect((await runs()).length).toBe(before);
    expect((await audit()).find((e) => e.action === "email.rejected")?.detail?.reason).toBe(
      "sender_not_allowed",
    );
  });

  it("rejects and audits mail to an unknown address", async () => {
    await setup([SENDER]);
    const message = inboundEmail(k06Message(), {
      from: SENDER,
      to: "orders-unknown@in.kit.example",
    });
    await worker.email(message, env);
    expect(message.rejected).toBe("Unknown recipient.");
    const system = await createOrgData(env, SYSTEM_AUDIT_ORG).audit.list();
    expect(
      system.some(
        (e) =>
          e.action === "email.rejected" &&
          (e.detail as { reason?: string }).reason === "unknown_address",
      ),
    ).toBe(true);
  });

  it("requires DMARC unless turned off, and trusts only Cloudflare's own result header", async () => {
    const address = await setup([SENDER]);
    const strict = { ...env, EMAIL_REQUIRE_DMARC: undefined };
    const spoofed = inboundEmail(k06Message(), { from: SENDER, to: address });
    await worker.email(spoofed, strict);
    expect(spoofed.rejected).toMatch(/could not be verified/);
    const forged = k06Message({
      "Authentication-Results": "mx.cloudflare.net; dmarc=fail",
      "X-Note": "x",
    }).replace("X-Note: x", "Authentication-Results: mx.cloudflare.net; dmarc=pass");
    const forgedMessage = inboundEmail(forged, { from: SENDER, to: address });
    await worker.email(forgedMessage, strict);
    expect(forgedMessage.rejected).toMatch(/could not be verified/);
    const verified = inboundEmail(
      k06Message({
        "Authentication-Results": "mx.cloudflare.net; dkim=pass; spf=pass; dmarc=pass",
      }),
      { from: SENDER, to: address },
    );
    await worker.email(verified, strict);
    expect(verified.rejected).toBeNull();
  });
});

async function uploadK03() {
  const res = await client.upload("/runs", {
    document: [{ name: "order.txt", bytes: k03Order, type: "text/plain" }],
  });
  expect(res.status).toBe(201);
  return client.waitForRun<Detail>(((await res.json()) as { id: string }).id);
}

describe("learning from corrections", () => {
  it("a corrected match teaches the customer's part number for the next order", async () => {
    await setup([]);
    const first = await uploadK03();
    const line = first.items.find((i) => i.data.code === "XQ-77");
    expect(line?.data).toMatchObject({ sku: "SKU-100", matchedBy: "description" });
    expect(line?.flags.map((f) => f.code)).toContain("match_by_description");

    const patch = await client.call(
      `/runs/${first.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "SKU-200" } }, "PATCH"),
    );
    expect(((await patch.json()) as { item: Line }).item.data).toMatchObject({
      sku: "SKU-200",
      matchedBy: "reviewer",
    });
    const approve = await client.call(`/runs/${first.run.id}/approve`, client.json({}));
    expect(
      ((await approve.json()) as { learned: { set: string; added: number }[] }).learned,
    ).toEqual([expect.objectContaining({ set: "aliases", added: 1 })]);

    const second = await uploadK03();
    const again = second.items.find((i) => i.data.code === "XQ-77");
    expect(again?.data).toMatchObject({ sku: "SKU-200", matchedBy: "alias" });
    expect(again?.flags.filter((f) => f.severity !== "info")).toEqual([]);
  });

  it("a SKU that is not in the catalog blocks approval", async () => {
    await setup([]);
    const run = await uploadK03();
    const line = run.items.find((i) => i.data.code === "XQ-77");
    const patch = await client.call(
      `/runs/${run.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "NOPE-1" } }, "PATCH"),
    );
    expect(
      ((await patch.json()) as { item: Line }).item.flags.find(
        (f) => f.code === "sku_not_in_catalog",
      )?.severity,
    ).toBe("block");
    expect((await client.call(`/runs/${run.run.id}/approve`, client.json({}))).status).toBe(409);
  });
});

describe("exports in the org's own layout", () => {
  it("follow the org's relabelled, reordered and hidden columns", async () => {
    await setup([]);
    const run = await uploadK03();
    const line = run.items.find((i) => i.data.code === "XQ-77");
    await client.call(
      `/runs/${run.run.id}/items/${line?.id}`,
      client.json({ set: { sku: "SKU-200" } }, "PATCH"),
    );
    expect((await client.call(`/runs/${run.run.id}/approve`, client.json({}))).status).toBe(200);
    const overrides = {
      fields: { sku: { label: "ItemCode" }, quantity: { label: "OrderQty" } },
      review: {
        hideColumns: ["code", "description", "catalogDescription", "note"],
        columnOrder: ["sku", "quantity"],
      },
    };
    expect((await client.call("/ui-overrides", client.json(overrides, "PUT"))).status).toBe(200);
    const exp = await client.call(
      `/runs/${run.run.id}/exports`,
      client.json({ exportId: "lines-csv" }),
    );
    const file = await client.call(`/exports/${((await exp.json()) as { id: string }).id}`);
    const lines = (await file.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(lines[0]).toBe("ItemCode,OrderQty");
    expect(lines).toContain("SKU-200,3");
    await client.call("/ui-overrides", client.json({}, "PUT"));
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
    const bad = new FormData();
    bad.append("document", new File([k03Order], "order.txt", { type: "text/plain" }));
    bad.append("expected", new File(['{"not":"the format"}'], "expected.json"));
    expect(
      (await client.call(`/eval-sets/${id}/cases`, { method: "POST", body: bad })).status,
    ).toBe(422);
    const form = new FormData();
    form.append("name", "ORD-3");
    form.append("document", new File([k03Order], "order.txt", { type: "text/plain" }));
    form.append(
      "expected",
      new File([JSON.stringify(k03Expected)], "expected.json", { type: "application/json" }),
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
      if (body.result.status === "done" || body.result.status === "failed") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    // The model's wrong pick is flagged, so the case passes the default rule.
    expect(body?.result).toMatchObject({ status: "done", passed: true });
    expect(body?.report?.cases[0]).toMatchObject({
      id: "ORD-3",
      counts: { wrong_flagged: 1, wrong_unflagged: 0, missed_unflagged: 0 },
    });
    const html = await client.call(`/eval-results/${resultId}/report`);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(await html.text()).toContain("ORD-3");
  });
});
