/**
 * pnpm --filter statement-reconciler fixtures
 *
 * Regenerates the synthetic replay cases and records the scripted model's answers into
 * fixtures/llm-cache through the real createLlm record path. Tests then replay those
 * recordings exactly as they will replay real ones once API keys exist (LIVE_LLM=1).
 */
import path from "node:path";
import { recordSyntheticCases } from "@kit/evals/node";

import pack from "../pack";
import { generateStatementCase, type StatementCaseSpec } from "./documents";

export const CASES: StatementCaseSpec[] = [
  {
    id: "c01-classic-two-findings",
    seed: 101,
    layout: "classic",
    currency: "NGN",
    supplier: "Northwind Fasteners Ltd",
    dateStyle: "dmy",
    plant: [{ kind: "missing_in_ledger" }, { kind: "amount_mismatch" }],
    tags: ["familiar"],
  },
  {
    id: "c02-classic-clean",
    seed: 102,
    layout: "classic",
    currency: "NGN",
    supplier: "Lagos Industrial Supplies Ltd",
    dateStyle: "dmy",
    plant: [],
    tags: ["familiar", "clean"],
  },
  {
    id: "c03-single-amount-credit-payment",
    seed: 103,
    layout: "single-amount",
    currency: "USD",
    supplier: "Atlas Bearings Inc",
    dateStyle: "iso",
    plant: [{ kind: "unposted_credit" }, { kind: "payment_not_shown" }],
    tags: ["familiar"],
  },
  {
    id: "c04-running-balance-duplicate",
    seed: 104,
    layout: "running-balance",
    currency: "GBP",
    supplier: "Pennine Electrical Ltd",
    dateStyle: "dmy",
    plant: [{ kind: "duplicate_invoice", where: "ledger" }, { kind: "missing_on_statement" }],
    tags: ["familiar"],
  },
  {
    id: "c05-scanned-two-findings",
    seed: 105,
    layout: "scanned",
    currency: "NGN",
    supplier: "Eko Hardware Ltd",
    dateStyle: "dmy",
    plant: [{ kind: "amount_mismatch" }, { kind: "missing_in_ledger" }],
    tags: ["unfamiliar", "scanned"],
  },
  {
    id: "c06-xlsx-statement-duplicate",
    seed: 106,
    layout: "xlsx",
    currency: "NGN",
    supplier: "Harmattan Paints Ltd",
    dateStyle: "dmy",
    plant: [{ kind: "duplicate_invoice", where: "statement" }, { kind: "unposted_credit" }],
    tags: ["unfamiliar", "spreadsheet"],
  },
  {
    id: "c07-csv-clean",
    seed: 107,
    layout: "csv",
    currency: "USD",
    supplier: "Keystone Tools LLC",
    dateStyle: "iso",
    plant: [],
    tags: ["unfamiliar", "spreadsheet", "clean"],
  },
  {
    id: "c08-classic-every-kind",
    seed: 108,
    layout: "classic",
    currency: "NGN",
    supplier: "Abuja Steel Traders Ltd",
    dateStyle: "dmy",
    invoices: 12,
    plant: [
      { kind: "missing_in_ledger" },
      { kind: "missing_on_statement" },
      { kind: "amount_mismatch" },
      { kind: "duplicate_invoice", where: "ledger" },
      { kind: "unposted_credit" },
      { kind: "payment_not_shown" },
    ],
    tags: ["familiar"],
  },
  {
    id: "c09-single-amount-clean",
    seed: 109,
    layout: "single-amount",
    currency: "GBP",
    supplier: "Thames Fixings Ltd",
    dateStyle: "long",
    plant: [],
    tags: ["familiar", "clean"],
  },
  {
    id: "c10-running-balance-payment",
    seed: 110,
    layout: "running-balance",
    currency: "NGN",
    supplier: "Kano Agro Chemicals Ltd",
    dateStyle: "iso",
    plant: [{ kind: "payment_not_shown" }, { kind: "amount_mismatch" }],
    tags: ["familiar"],
  },
  {
    id: "c11-model-fabricated-amount",
    seed: 111,
    layout: "classic",
    currency: "USD",
    supplier: "Granite Supply Co",
    dateStyle: "iso",
    plant: [{ kind: "missing_in_ledger" }],
    modelErrors: [{ kind: "fabricated_amount", line: 2 }],
    tags: ["model-error"],
  },
  {
    id: "c12-model-dropped-line",
    seed: 112,
    layout: "single-amount",
    currency: "NGN",
    supplier: "Delta Valves Ltd",
    dateStyle: "dmy",
    plant: [{ kind: "amount_mismatch" }],
    modelErrors: [{ kind: "drop_line", line: 3 }],
    tags: ["model-error"],
  },
  {
    id: "c13-model-abstains",
    seed: 113,
    layout: "running-balance",
    currency: "USD",
    supplier: "Summit Pumps Inc",
    dateStyle: "long",
    plant: [],
    modelErrors: [{ kind: "abstain_amount", line: 1 }],
    tags: ["model-error", "clean"],
  },
  {
    id: "c14-multi-page",
    seed: 114,
    layout: "classic",
    currency: "NGN",
    supplier: "Ibadan Packaging Ltd",
    dateStyle: "dmy",
    invoices: 30,
    plant: [{ kind: "missing_on_statement" }, { kind: "duplicate_invoice", where: "ledger" }],
    tags: ["familiar", "multi-page"],
  },
  {
    id: "c15-scanned-clean",
    seed: 115,
    layout: "scanned",
    currency: "GBP",
    supplier: "Clyde Marine Spares Ltd",
    dateStyle: "long",
    plant: [],
    tags: ["unfamiliar", "scanned", "clean"],
  },
];

const productDir = path.resolve(import.meta.dirname, "..");
const generated = await Promise.all(CASES.map((spec) => generateStatementCase(spec)));
await recordSyntheticCases({
  productDir,
  pack,
  cases: generated.map((g) => ({
    id: g.spec.id,
    inputs: [
      {
        kind: "statement",
        filename: g.statement.filename,
        bytes: g.statement.bytes,
        contentType: g.statement.contentType,
      },
    ],
    reference: { ledger: { filename: "ledger.csv", bytes: g.ledgerCsv } },
    expected: g.expected,
    meta: g.meta,
    scripted: { [g.statement.filename]: g.scriptedExtraction },
  })),
  onCase: (c, result) => {
    const expected = (c.expected as { items: unknown[] }).items.length;
    const blocks = result.runFlags.filter((f) => f.severity === "block").map((f) => f.code);
    console.log(
      `${c.id.padEnd(36)} items=${String(result.items.length).padStart(2)} expected=${String(expected).padStart(2)} runBlocks=[${blocks.join(",")}]`,
    );
  },
});
