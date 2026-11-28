import { definePack } from "@kit/core";
import {
  findDuplicateInvoices,
  findLedgerOnlyItems,
  findUnpostedCredits,
  matchLinesToLedger,
  summarize,
} from "./checks";
import { inputs, reference } from "./definition";
import { MISMATCH_KINDS, MismatchSchema, SummarySchema } from "./schemas";
import { uiManifest } from "./ui";

export default definePack({
  id: "statement-reconciler",
  name: "Supplier statement reconciler",
  version: "0.1.0",
  inputs,
  reference,
  checks: [matchLinesToLedger, findDuplicateInvoices, findUnpostedCredits, findLedgerOnlyItems],
  result: {
    kinds: MISMATCH_KINDS,
    itemSchema: MismatchSchema,
    summarySchema: SummarySchema,
    summarize,
  },
  ui: uiManifest,
  // Columns follow the review table in ui.ts (plus review status and flags).
  exports: [{ id: "mismatches-csv", label: "Mismatch list (CSV)", format: "csv" }],
});
