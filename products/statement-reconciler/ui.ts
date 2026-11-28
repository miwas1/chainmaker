import { defineUi } from "@kit/core";

/** The product's interface, rendered by @kit/ui. Paths are checked against the schemas. */
export const uiManifest = defineUi({
  branding: {
    name: "Statement Reconciler",
    accent: "#0f766e",
    tagline: "Supplier statements checked against your payables ledger, line by line.",
  },
  nav: [
    { view: "runs", label: "Reconciliations" },
    { view: "intake", label: "New reconciliation", roles: ["owner", "reviewer"] },
    { view: "reference", set: "ledger", label: "Ledger" },
    { view: "usage", label: "Usage", roles: ["owner"] },
    { view: "settings", label: "Settings", roles: ["owner"] },
  ],
  views: {
    intake: {
      title: "New reconciliation",
      inputs: ["statement"],
      reference: ["ledger"],
      help: "Upload the supplier's statement (PDF, scan, photo, XLSX or CSV). It is checked against the active ledger version.",
    },
    runs: {
      title: "Reconciliations",
      columns: [
        "createdAt",
        "summary.supplierName",
        "summary.statementDate",
        "summary.difference",
        "summary.mismatchCount",
        "status",
      ],
    },
    review: {
      layout: "split",
      panels: [
        {
          type: "summary",
          fields: [
            "supplierName",
            "statementDate",
            "statementBalance",
            "ledgerBalance",
            "difference",
            "unexplained",
          ],
        },
        { type: "flags", title: "Needs attention" },
        {
          type: "table",
          source: "items",
          groupBy: "kind",
          columns: [
            { path: "reference" },
            { path: "documentType", label: "Type" },
            { path: "statementDate", label: "Statement date", format: "date" },
            { path: "statementAmount", format: "money" },
            { path: "ledgerAmount", format: "money" },
            { path: "difference", format: "money", emphasis: "nonzero" },
            { path: "note", format: "longtext" },
          ],
        },
        { type: "custom", component: "ledger-drilldown", title: "Ledger rows behind this finding" },
      ],
    },
    reference: {
      ledger: {
        title: "Payables ledger",
        columns: ["supplier", "documentNumber", "date", "type", "amount", "status"],
      },
    },
  },
  fields: {
    statementDate: { format: "date" },
    statementBalance: { label: "Statement balance" },
    ledgerBalance: { label: "Ledger balance" },
    unexplained: { label: "Unexplained difference" },
    documentType: { label: "Type" },
  },
});
