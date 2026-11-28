import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import expected01 from "../../fixtures/cases/c01-classic-two-findings/expected.json";
import statement01 from "../../fixtures/cases/c01-classic-two-findings/inputs/statement-c01-classic-two-findings.pdf?inline";
import ledger01 from "../../fixtures/cases/c01-classic-two-findings/reference/ledger.csv?raw";
import statement11 from "../../fixtures/cases/c11-model-fabricated-amount/inputs/statement-c11-model-fabricated-amount.pdf?inline";
import ledger11 from "../../fixtures/cases/c11-model-fabricated-amount/reference/ledger.csv?raw";

// Runs inside the Workers runtime: real D1, R2 and Workflows (local), recorded model responses.

const api = (path: string, init?: RequestInit) =>
  exports.default.fetch(`http://localhost/api${path}`, init);
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function bytesFromDataUrl(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(",") + 1);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function importLedger(csv: string) {
  const form = new FormData();
  form.append("file", new File([csv], "ledger.csv", { type: "text/csv" }));
  const res = await api("/reference/ledger", { method: "POST", body: form });
  expect(res.status).toBe(201);
  return (await res.json()) as { version: number; rowCount: number };
}

async function startRun(pdfDataUrl: string, filename: string) {
  const form = new FormData();
  form.append(
    "statement",
    new File([bytesFromDataUrl(pdfDataUrl)], filename, { type: "application/pdf" }),
  );
  const res = await api("/runs", { method: "POST", body: form });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

interface RunDetail {
  run: {
    id: string;
    status: string;
    summary: Record<string, unknown>;
    runFlags: { code: string; severity: string; resolved?: unknown }[];
    firstOpenedAt: string | null;
  };
  items: {
    id: string;
    kind: string;
    key: string;
    status: string;
    data: Record<string, unknown>;
    flags: { code: string; severity: string; path?: string }[];
    fieldSources: Record<string, { status: string; source: { kind: string } }>;
  }[];
  canApprove: boolean;
}

async function waitForReview(id: string): Promise<RunDetail> {
  for (let i = 0; i < 200; i++) {
    const res = await api(`/runs/${id}`);
    const body = (await res.json()) as RunDetail;
    if (!["received", "processing"].includes(body.run.status)) return body;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("run did not finish");
}

describe("statement reconciler, upload to export", () => {
  it("refuses a run before the ledger is imported", async () => {
    const form = new FormData();
    form.append(
      "statement",
      new File([bytesFromDataUrl(statement01)], "s.pdf", { type: "application/pdf" }),
    );
    const res = await api("/runs", { method: "POST", body: form });
    expect(res.status).toBe(409);
  });

  it("imports a ledger, reconciles a statement, takes edits and approval, and exports CSV", async () => {
    const imported = await importLedger(ledger01);
    expect(imported.rowCount).toBeGreaterThan(10);

    const id = await startRun(statement01, "statement-c01.pdf");
    const detail = await waitForReview(id);
    expect(detail.run.status).toBe("in_review");
    expect(detail.run.firstOpenedAt).not.toBeNull();

    // The planted discrepancies come back as items, with verified sources.
    const keys = detail.items.map((i) => i.key).sort();
    expect(keys).toEqual(expected01.items.map((i) => i.key).sort());
    for (const exp of expected01.items) {
      const item = detail.items.find((i) => i.key === exp.key);
      expect(item?.data.difference).toMatchObject({ amountMinor: exp.differenceMinor });
      expect(item?.fieldSources.statementAmount).toMatchObject({
        status: "verified",
        source: { kind: "pdf" },
      });
    }
    expect(detail.run.summary.difference).toEqual({
      amountMinor: expected01.summary.differenceMinor,
      currency: "NGN",
    });
    expect(detail.run.runFlags.filter((f) => f.severity === "block")).toEqual([]);

    // Edit one item: a correction is stored and the item becomes "edited".
    const target = detail.items[0];
    if (!target) throw new Error("no items");
    const edit = await api(
      `/runs/${id}/items/${target.id}`,
      json("PATCH", { set: { note: "Supplier confirmed by phone" } }),
    );
    expect(edit.status).toBe(200);
    expect(((await edit.json()) as { item: { status: string } }).item.status).toBe("edited");

    // Invalid edits are rejected by the item schema.
    const bad = await api(
      `/runs/${id}/items/${target.id}`,
      json("PATCH", { set: { difference: "lots" } }),
    );
    expect(bad.status).toBe(422);

    // Approve the run (remaining items are approved with it), then export.
    const approve = await api(`/runs/${id}/approve`, json("POST", {}));
    expect(approve.status).toBe(200);
    const created = await api(`/runs/${id}/exports`, json("POST", { exportId: "mismatches-csv" }));
    expect(created.status).toBe(201);
    const { id: exportId } = (await created.json()) as { id: string };
    const download = await api(`/exports/${exportId}`);
    expect(download.headers.get("content-disposition")).toMatch(/attachment/);
    const csv = await download.text();
    expect(csv.split("\r\n")[0]).toContain("Finding,Reference");
    for (const exp of expected01.items) expect(csv).toContain(exp.reference);
    expect(csv).toContain("Supplier confirmed by phone");

    const after = (await (await api(`/runs/${id}`)).json()) as RunDetail;
    expect(after.run.status).toBe("exported");
  });

  it("flags a fabricated quote as unverified and blocks approval until resolved", async () => {
    await importLedger(ledger11);
    const id = await startRun(statement11, "statement-c11.pdf");
    const detail = await waitForReview(id);
    const unverified = detail.items
      .flatMap((i) => i.flags)
      .filter((f) => f.code === "source_unverified");
    expect(unverified.length).toBeGreaterThan(0);
    expect(unverified.every((f) => f.severity === "block")).toBe(true);
    expect(detail.run.runFlags.map((f) => f.code)).toContain("statement_does_not_add_up");
    expect(detail.canApprove).toBe(false);
    const res = await api(`/runs/${id}/approve`, json("POST", {}));
    expect(res.status).toBe(409);
  });

  it("never signs in the development identity off localhost", async () => {
    const res = await exports.default.fetch("https://reconcile.example.com/api/runs");
    expect(res.status).toBe(401);
  });

  it("serves documents only through the API and 404s unknown ids", async () => {
    const res = await api("/documents/does-not-exist/content");
    expect(res.status).toBe(404);
  });
});
