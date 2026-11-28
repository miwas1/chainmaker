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
  exports: [
    {
      id: "mismatches-csv",
      label: "Mismatch list (CSV)",
      format: "csv",
      columns: [
        { path: "kind", header: "Finding" },
        { path: "data.reference", header: "Reference" },
        { path: "data.documentType", header: "Document type" },
        { path: "data.statementDate", header: "Statement date", format: "date" },
        { path: "data.statementAmount", header: "Statement amount", format: "money" },
        { path: "data.ledgerDate", header: "Ledger date", format: "date" },
        { path: "data.ledgerAmount", header: "Ledger amount", format: "money" },
        { path: "data.difference", header: "Difference", format: "money" },
        { path: "data.note", header: "Note" },
        { path: "status", header: "Review status" },
        { path: "flags", header: "Flags", format: "flags" },
      ],
    },
  ],
});
