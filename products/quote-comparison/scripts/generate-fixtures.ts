/**
 * pnpm --filter quote-comparison fixtures
 *
 * Regenerates the synthetic replay cases and records the scripted model's answers into
 * fixtures/llm-cache through the real createLlm record path.
 */
import path from "node:path";
import { recordSyntheticCases } from "@kit/evals/node";

import pack from "../pack";
import { generateQuoteCase, type QuoteCaseSpec, type SupplierSpec } from "./documents";

const L = [
  {
    code: "REQ-1001",
    description: "Hex bolt M8x40 zinc plated",
    tiers: [100, 500, 1000],
    altDescription: "Zinc plated hex bolt M8x40",
  },
  {
    code: "REQ-1002",
    description: "Flat washer M8 stainless",
    tiers: [100, 500, 1000],
    altDescription: "Stainless flat washer M8",
  },
  {
    code: "REQ-1003",
    description: "Nylon cable tie 300mm black",
    tiers: [100, 500, 1000],
    altDescription: "Black nylon cable tie 300mm",
  },
  {
    code: "REQ-1004",
    description: "Safety gloves nitrile large",
    tiers: [100, 500, 1000],
    altDescription: "Nitrile safety gloves large",
  },
];
const DOZEN = [
  { code: "REQ-2001", description: "Masking tape 48mm", tiers: [120, 600, 1200] },
  { code: "REQ-2002", description: "Marker pen permanent black", tiers: [120, 600, 1200] },
];

const apex: SupplierSpec = {
  name: "Apex Fasteners Ltd",
  format: "pdf",
  currency: "NGN",
  unit: "each",
  freight: "25,000.00",
  leadTime: "10 working days",
  validDays: 30,
  priceLevel: 1,
};
const global: SupplierSpec = {
  name: "Global Industrial Supply Inc",
  format: "xlsx",
  currency: "USD",
  unit: "box of 100",
  freight: "120.00",
  leadTime: "2-3 weeks",
  validDays: 30,
  priceLevel: 0.95,
};
const mainland: SupplierSpec = {
  name: "Mainland Hardware Ltd",
  format: "text",
  currency: "NGN",
  unit: "pack of 50",
  freight: "included",
  leadTime: "Ex stock",
  validDays: 14,
  priceLevel: 1.08,
};
const euro: SupplierSpec = {
  name: "EuroTools GmbH",
  format: "pdf",
  currency: "EUR",
  unit: "each",
  freight: "FOB Hamburg",
  leadTime: "TBC",
  validDays: 21,
  priceLevel: 0.9,
};
const brit: SupplierSpec = {
  name: "Brit Bolts Ltd",
  format: "xlsx",
  currency: "GBP",
  unit: "dozen",
  freight: "included",
  leadTime: "5 days",
  validDays: 30,
  priceLevel: 1.02,
};

export const CASES: QuoteCaseSpec[] = [
  {
    id: "q01-three-suppliers-clean",
    seed: 201,
    tags: ["familiar", "clean"],
    lines: L.slice(0, 2),
    suppliers: [apex, global, mainland],
  },
  {
    id: "q02-currency-not-stated",
    seed: 202,
    tags: ["familiar"],
    lines: L.slice(0, 2),
    suppliers: [apex, { ...global, format: "pdf", hideCurrency: true }],
  },
  {
    id: "q03-freight-and-lead-time-missing",
    seed: 203,
    tags: ["familiar"],
    lines: L.slice(0, 2),
    suppliers: [euro, { ...apex, format: "xlsx" }, mainland],
  },
  {
    id: "q04-tier-not-quoted",
    seed: 204,
    tags: ["familiar"],
    lines: L.slice(0, 3),
    suppliers: [apex, { ...global, skipTier: 2 }, mainland],
  },
  {
    id: "q05-pack-size-missing",
    seed: 205,
    tags: ["familiar"],
    lines: L.slice(0, 2),
    suppliers: [{ ...apex, unit: "box" }, global],
  },
  {
    id: "q06-expired-quote",
    seed: 206,
    tags: ["familiar"],
    lines: L.slice(0, 2),
    suppliers: [apex, { ...mainland, validDays: -5 }],
  },
  {
    id: "q07-descriptions-only",
    seed: 207,
    tags: ["unfamiliar"],
    lines: L.slice(0, 3),
    suppliers: [
      { ...euro, format: "text", descriptionsOnly: true, freight: "350.00", leadTime: "3 weeks" },
      apex,
      global,
    ],
  },
  {
    id: "q08-scanned-quote",
    seed: 208,
    tags: ["unfamiliar", "scanned"],
    lines: L.slice(0, 2),
    suppliers: [{ ...global, format: "scanned" }, mainland],
  },
  {
    id: "q09-dozens-and-gbp",
    seed: 209,
    tags: ["unfamiliar"],
    lines: DOZEN,
    suppliers: [brit, { ...apex, format: "text" }],
  },
  {
    id: "q10-model-fabricated-price",
    seed: 210,
    tags: ["model-error"],
    lines: L.slice(0, 2),
    suppliers: [apex, global],
    modelErrors: [{ kind: "fabricated_price", supplier: 0, line: 1 }],
  },
  {
    id: "q11-four-lines-mixed",
    seed: 211,
    tags: ["familiar"],
    lines: L,
    suppliers: [
      apex,
      { ...global, format: "text", unit: "pack of 50", skipTier: 0 },
      { ...euro, format: "xlsx", unit: "box of 25", leadTime: "3 weeks" },
    ],
  },
  {
    id: "q12-two-local-suppliers",
    seed: 212,
    tags: ["familiar", "clean"],
    lines: L.slice(1, 3),
    suppliers: [
      { ...apex, format: "xlsx" },
      { ...mainland, format: "pdf" },
    ],
  },
];

const productDir = path.resolve(import.meta.dirname, "..");
const generated = await Promise.all(CASES.map((spec) => generateQuoteCase(spec)));
await recordSyntheticCases({
  productDir,
  pack,
  cases: generated.map((g) => ({
    id: g.spec.id,
    inputs: [
      {
        kind: "request",
        filename: g.request.filename,
        bytes: g.request.bytes,
        contentType: g.request.contentType,
      },
      ...g.quotes.map((q) => ({
        kind: "quote",
        filename: q.filename,
        bytes: q.bytes,
        contentType: q.contentType,
      })),
    ],
    reference: {
      rates: { filename: "rates.csv", bytes: g.rates },
      units: { filename: "units.csv", bytes: g.units },
    },
    expected: g.expected,
    meta: g.meta,
    scripted: g.scripted,
  })),
  onCase: (c, result) => {
    const flagged = result.items.filter((i) => i.flags.some((f) => f.severity !== "info")).length;
    console.log(
      `${c.id.padEnd(36)} cells=${String(result.items.length).padStart(3)} flagged=${String(flagged).padStart(3)} runBlocks=[${result.runFlags
        .filter((f) => f.severity === "block")
        .map((f) => f.code)
        .join(",")}]`,
    );
  },
});
