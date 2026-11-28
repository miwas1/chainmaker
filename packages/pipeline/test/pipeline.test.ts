import { sourced, sourcedRecord } from "@kit/core";
import { renderScannedPdf, renderTextPdf } from "@kit/testing/node";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createReferenceAccessor,
  importReference,
  mergeExtractions,
  offsetPages,
  prepareDocument,
  splitPdf,
  valueInQuote,
  verifyExtraction,
} from "../src/index";

const enc = new TextEncoder();

async function textPdf() {
  return renderTextPdf([
    (p) => {
      p.text(50, 50, "Statement for Acme Supplies Ltd", { size: 14 });
      p.text(50, 100, "14/10/2026");
      p.text(130, 100, "INV-1042");
      p.text(400, 100, "1,284.50", { align: "right" });
    },
    (p) => p.text(50, 50, "Closing balance 3,210.00"),
  ]);
}

const Schema = z.object({
  supplier: sourced(z.string()),
  closing: sourced(z.string(), { critical: true }),
  lines: z.array(
    sourcedRecord(
      { date: z.string(), reference: z.string(), amount: z.string() },
      { critical: true },
    ),
  ),
});

describe("prepare", () => {
  it("extracts per-page text from a text PDF", async () => {
    const bytes = await textPdf();
    const prepared = await prepareDocument({
      documentId: "d1",
      filename: "s.pdf",
      bytes,
      inputKind: "statement",
    });
    expect(prepared.type).toBe("pdf");
    expect(prepared.pageCount).toBe(2);
    expect(prepared.pages?.[0]?.text).toContain("INV-1042");
    expect(prepared.pages?.[0]?.scanned).toBe(false);
    expect(prepared.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("marks image-only PDF pages as scanned", async () => {
    const bytes = await renderScannedPdf([(p) => p.text(50, 50, "Statement")], { scale: 1 });
    const prepared = await prepareDocument({
      documentId: "d2",
      filename: "scan.pdf",
      bytes,
      inputKind: "statement",
    });
    expect(prepared.pages?.[0]?.scanned).toBe(true);
  });

  it("parses CSV with row numbers, keeping text as printed", async () => {
    const csv = enc.encode('Doc No,Amount\nINV-007,"1,284.50"\n00123,10.00\n');
    const prepared = await prepareDocument({
      documentId: "d3",
      filename: "l.csv",
      bytes: csv,
      inputKind: "x",
    });
    expect(prepared.sheets?.[0]?.rows).toEqual([
      { row: 1, cells: ["Doc No", "Amount"] },
      { row: 2, cells: ["INV-007", "1,284.50"] },
      { row: 3, cells: ["00123", "10.00"] },
    ]);
  });

  it("flags empty, broken and oversized files as unreadable", async () => {
    const empty = await prepareDocument({
      documentId: "e",
      filename: "e.pdf",
      bytes: new Uint8Array(),
      inputKind: "x",
    });
    expect(empty.problems[0]?.code).toBe("document_unreadable");
    const broken = await prepareDocument({
      documentId: "b",
      filename: "b.pdf",
      bytes: enc.encode("%PDF-1.4 garbage"),
      inputKind: "x",
    });
    expect(broken.problems[0]).toMatchObject({ code: "document_unreadable", severity: "block" });
    const big = await prepareDocument(
      { documentId: "g", filename: "g.txt", bytes: enc.encode("x".repeat(100)), inputKind: "x" },
      { maxBytes: 10 },
    );
    expect(big.problems[0]?.message).toMatch(/larger/);
  });
});

describe("verify sources", () => {
  it("verifies real quotes and marks a fabricated quote unverified with a flag", async () => {
    const prepared = await prepareDocument({
      documentId: "d1",
      filename: "s.pdf",
      bytes: await textPdf(),
      inputKind: "statement",
    });
    const raw = {
      supplier: {
        value: "Acme Supplies Ltd",
        quote: "Statement for Acme Supplies Ltd",
        page: 1,
        row: null,
      },
      closing: { value: "3,210.00", quote: "Closing balance 3,210.00", page: 2, row: null },
      lines: [
        {
          date: "14/10/2026",
          reference: "INV-1042",
          amount: "1,284.50",
          quote: "14/10/2026 INV-1042 1,284.50",
          page: 1,
          row: null,
        },
        // Fabricated: this line is not in the document.
        {
          date: "15/10/2026",
          reference: "INV-9999",
          amount: "500.00",
          quote: "15/10/2026 INV-9999 500.00",
          page: 1,
          row: null,
        },
      ],
    };
    const result = verifyExtraction(Schema, raw, prepared);
    const data = result.data as {
      supplier: { sourceStatus: string };
      closing: { sourceStatus: string };
      lines: { reference: { sourceStatus: string }; amount: { sourceStatus: string } }[];
    };
    expect(data.supplier.sourceStatus).toBe("verified");
    expect(data.closing.sourceStatus).toBe("verified");
    expect(data.lines[0]?.amount.sourceStatus).toBe("verified");
    expect(data.lines[1]?.reference.sourceStatus).toBe("unverified");
    expect(result.flags).toContainEqual(
      expect.objectContaining({
        code: "source_unverified",
        path: "lines.1.amount",
        severity: "block",
      }),
    );
    expect(result.flags.filter((f) => f.path?.startsWith("lines.0"))).toEqual([]);
  });

  it("catches a real quote paired with a different value", async () => {
    const prepared = await prepareDocument({
      documentId: "d1",
      filename: "s.pdf",
      bytes: await textPdf(),
      inputKind: "statement",
    });
    const raw = {
      supplier: { value: null, quote: null, page: null, row: null, note: "not printed" },
      closing: { value: "3,201.00", quote: "Closing balance 3,210.00", page: 2, row: null },
      lines: [],
    };
    const result = verifyExtraction(Schema, raw, prepared);
    expect((result.data as { closing: { sourceStatus: string } }).closing.sourceStatus).toBe(
      "unverified",
    );
    expect(result.flags.map((f) => f.code).sort()).toEqual(["source_unverified", "value_missing"]);
  });

  it("corrects the page when the quote is on another page", async () => {
    const prepared = await prepareDocument({
      documentId: "d1",
      filename: "s.pdf",
      bytes: await textPdf(),
      inputKind: "statement",
    });
    const raw = {
      supplier: null,
      closing: { value: "3,210.00", quote: "Closing balance 3,210.00", page: 1, row: null },
      lines: [],
    };
    const data = verifyExtraction(Schema, raw, prepared).data as {
      closing: { sourceStatus: string; source: { page: number } };
    };
    expect(data.closing).toMatchObject({ sourceStatus: "verified", source: { page: 2 } });
  });

  it("verifies spreadsheet rows by row number and value", async () => {
    const csv = enc.encode('Date,Ref,Amount\n14/10/2026,INV-1042,"1,284.50"\n');
    const prepared = await prepareDocument({
      documentId: "s",
      filename: "s.csv",
      bytes: csv,
      inputKind: "x",
    });
    const raw = {
      supplier: null,
      closing: null,
      lines: [
        {
          date: "14/10/2026",
          reference: "INV-1042",
          amount: "1,284.50",
          quote: null,
          page: null,
          row: 2,
        },
        {
          date: "14/10/2026",
          reference: "INV-1042",
          amount: "9.99",
          quote: null,
          page: null,
          row: 2,
        },
      ],
    };
    const data = verifyExtraction(Schema, raw, prepared).data as {
      lines: { amount: { sourceStatus: string; source: unknown } }[];
    };
    expect(data.lines[0]?.amount).toMatchObject({
      sourceStatus: "verified",
      source: { kind: "sheet", row: 2 },
    });
    expect(data.lines[1]?.amount.sourceStatus).toBe("unverified");
  });

  it("matches numbers regardless of separators but not inside other numbers", () => {
    expect(valueInQuote("1284.50", "INV-1 1,284.50")).toBe(true);
    expect(valueInQuote("10", "14/10/2026")).toBe(false);
    expect(valueInQuote("INV-1042", "inv-1042 widgets")).toBe(true);
    // A space-grouped reading must not hide the plain one.
    expect(valueInQuote("106,734.00", "black 2 pack of 50 106,734.00")).toBe(true);
    expect(valueInQuote("1 284,50", "total 1 284,50")).toBe(true);
  });
});

describe("splitting and merging", () => {
  it("splits a PDF by page range and offsets pages when merging", async () => {
    const chunks = await splitPdf(await textPdf(), 1);
    expect(chunks.map((c) => c.firstPage)).toEqual([1, 2]);
    const merged = mergeExtractions([
      { supplier: { value: "A", quote: "q", page: 1 }, lines: [{ quote: "x", page: 1 }] },
      offsetPages(
        { supplier: { value: null, quote: null, page: null }, lines: [{ quote: "y", page: 1 }] },
        1,
      ),
    ]) as { supplier: { value: string }; lines: { page: number }[] };
    expect(merged.supplier.value).toBe("A");
    expect(merged.lines.map((l) => l.page)).toEqual([1, 2]);
  });
});

describe("reference import", () => {
  const def = {
    label: "Ledger",
    rowSchema: z.object({
      documentNumber: z.string().min(1),
      amount: z.string().min(1),
      memo: z.string().optional(),
    }),
    columns: { documentNumber: ["Doc No", "Document Number"], amount: ["Amount"], memo: ["Memo"] },
    key: (r: { documentNumber: string }) => r.documentNumber,
    importFrom: ["csv" as const],
  };

  it("maps headers by alias, validates rows and builds lookups", async () => {
    const csv = enc.encode(
      "Ledger export\nDocument Number,Amount\nINV-1,10.00\n,5.00\ninv 2,7.00\n",
    );
    const prepared = await prepareDocument({
      documentId: "r",
      filename: "l.csv",
      bytes: csv,
      inputKind: "ref",
    });
    const imported = importReference(def, prepared);
    expect(imported.fatal).toBeUndefined();
    expect(imported.rows.map((r) => [r.rowNumber, r.key, r.normKey])).toEqual([
      [3, "INV-1", "INV1"],
      [5, "inv 2", "INV2"],
    ]);
    expect(imported.errors).toEqual([
      { row: 4, message: expect.stringContaining("documentNumber") },
    ]);
    const accessor = createReferenceAccessor({
      setId: "set1",
      version: 1,
      rows: imported.rows.map((r, i) => ({ ...r, id: `row${i}` })),
    });
    expect(accessor.byNormalizedKey("INV 2")[0]?.rowNumber).toBe(5);
    expect(accessor.source(accessor.all()[0] as never)).toEqual({
      kind: "reference",
      setId: "set1",
      rowId: "row0",
      rowNumber: 3,
    });
  });

  it("fails clearly when required columns are missing", async () => {
    const prepared = await prepareDocument({
      documentId: "r",
      filename: "l.csv",
      bytes: enc.encode("Document Number,Memo\nINV-1,x\n"),
      inputKind: "ref",
    });
    expect(importReference(def, prepared).fatal).toMatch(/amount/);
  });
});
